"""Daily, account-scoped billing snapshot. Never invoked by browser refreshes."""
import datetime
from decimal import Decimal
import json
import os
import boto3

KEY = 'monitoring/billing.json'
LOCK_KEY = 'monitoring/billing-lock.json'
ZERO = Decimal('0')

def amounts():
    return {'charges': ZERO, 'creditsAndRefunds': ZERO, 'net': ZERO}

def serialize_amounts(values):
    return {key: str(value) for key, value in values.items()}

def summarize(pages, account, start, end, collected_at):
    totals = amounts()
    services = {}
    days = {}
    seen = set()
    count = 0
    currencies = set()
    for page in pages:
        for period in page.get('ResultsByTime', []):
            date = period['TimePeriod']['Start']
            if not start <= date < end:
                raise ValueError('Unexpected billing date')
            day = days.setdefault(date, {**amounts(), 'reported': False, 'estimated': False})
            day['estimated'] |= period.get('Estimated', False)
            for group in period.get('Groups', []):
                service, record_type = group['Keys']
                # A group may appear only once per day, including across pages.
                key = (date, service, record_type)
                if key in seen:
                    raise ValueError('Duplicate cost group')
                seen.add(key)
                metric = group['Metrics']['UnblendedCost']
                currencies.add(metric['Unit'])
                value = Decimal(metric['Amount'])
                if not value.is_finite():
                    raise ValueError('Invalid cost amount')
                bucket = 'creditsAndRefunds' if record_type in ['Credit', 'Refund'] else 'charges'
                row = services.setdefault(service, amounts())
                for aggregate in [totals, day, row]:
                    aggregate[bucket] += value
                    aggregate['net'] += value
                day['reported'] = True
                count += 1
            if not period.get('Groups'):
                for metric in period.get('Total', {}).values():
                    if Decimal(metric['Amount']) != ZERO:
                        raise ValueError('Ungrouped cost cannot be assigned to services')
    if len(currencies) > 1:
        raise ValueError('Cannot combine currencies')
    daily = []
    date = datetime.date.fromisoformat(start)
    while date.isoformat() < end:
        key = date.isoformat()
        day = days.get(key)
        reported = bool(day and day['reported'])
        daily.append({'date': key, 'reported': reported,
                      'estimated': day['estimated'] if day else True,
                      **(serialize_amounts({k:day[k] for k in amounts()}) if reported else {k:None for k in amounts()})})
        date += datetime.timedelta(days=1)
    return {'schemaVersion': 1, 'status': 'available' if count else 'no-data',
            'accountId': account, 'scope': 'account', 'currency': next(iter(currencies), 'USD'),
            'period': {'start':start, 'endExclusive':end}, 'collectedAt': collected_at,
            'estimated': any(d['estimated'] for d in daily),
            'totals': serialize_amounts(totals) if count else None,
            'services': [{'name':name, **serialize_amounts(row)} for name,row in
                         sorted(services.items(), key=lambda item:(-item[1]['charges'],item[0]))],
            'daily': daily}

def safe_plan(raw):
    balance = raw.get('accountPlanRemainingCredits')
    expires = raw.get('accountPlanExpirationDate')
    return {'type':raw.get('accountPlanType'), 'status':raw.get('accountPlanStatus'),
            'remainingCredits': {'amount':str(balance['amount']), 'currency':balance['unit']} if balance else None,
            'expiresAt':expires.isoformat() if hasattr(expires, 'isoformat') else expires}

def acquire_lock(storage, bucket, now):
    # Conditional S3 writes bound duplicate invocations without reserving scarce Lambda concurrency.
    condition = {'IfNoneMatch':'*'}
    try:
        existing = storage.get_object(Bucket=bucket, Key=LOCK_KEY)
        lease = json.loads(existing['Body'].read())
        if int(lease['expiresAt']) > int(now.timestamp()):
            return False
        condition = {'IfMatch':existing['ETag']}
    except storage.exceptions.NoSuchKey:
        pass
    try:
        storage.put_object(Bucket=bucket, Key=LOCK_KEY,
                           Body=json.dumps({'expiresAt':int(now.timestamp())+300}).encode(),
                           ContentType='application/json', ServerSideEncryption='AES256', **condition)
        return True
    except Exception as error:
        if getattr(error, 'response', {}).get('Error', {}).get('Code') in ['PreconditionFailed','ConditionalRequestConflict']:
            return False
        raise

def handler(event, context):
    now = datetime.datetime.now(datetime.timezone.utc)
    today = now.date()
    account = os.environ['ACCOUNT_ID']
    bucket = os.environ['BILLING_BUCKET']
    storage = boto3.client('s3')
    previous = None
    try:
        previous = json.loads(storage.get_object(Bucket=bucket, Key=KEY)['Body'].read())
    except storage.exceptions.NoSuchKey:
        pass
    # Durable deduplication across Lambda cold starts and schedule retries.
    if (previous and previous.get('accountId') == account
            and previous.get('collection', {}).get('status') == 'ok'
            and previous.get('lastAttemptAt', '')[:10] == today.isoformat()):
        return {'status':'already-checked-today'}
    if not acquire_lock(storage, bucket, now):
        return {'status':'collection-already-in-progress'}
    start = today.replace(day=1).isoformat()
    end = (today + datetime.timedelta(days=1)).isoformat()
    stamp = now.isoformat()
    plan = None
    plan_error = None
    try:
        raw_plan = boto3.client('freetier', region_name='us-east-1').get_account_plan_state()
        if raw_plan['accountId'] != account:
            raise ValueError('Unexpected credit account')
        plan = safe_plan(raw_plan)
    except Exception as error:
        plan_error = type(error).__name__
    try:
        client = boto3.client('ce', region_name='us-east-1')
        params = {'TimePeriod':{'Start':start, 'End':end}, 'Granularity':'DAILY',
                  'Metrics':['UnblendedCost'],
                  'Filter':{'Dimensions':{'Key':'LINKED_ACCOUNT','Values':[account]}},
                  'GroupBy':[{'Type':'DIMENSION','Key':'SERVICE'},{'Type':'DIMENSION','Key':'RECORD_TYPE'}]}
        pages = []
        tokens = set()
        while True:
            page = client.get_cost_and_usage(**params)
            pages.append(page)
            token = page.get('NextPageToken')
            if not token:
                break
            if token in tokens:
                raise ValueError('Repeated billing page')
            tokens.add(token)
            params['NextPageToken'] = token
        report = summarize(pages, account, start, end, stamp)
        report.update(plan=plan, planUnavailable=plan_error is not None, lastAttemptAt=stamp,
                      collection={'status':'ok', 'costExplorerPages':len(pages)})
    except Exception as error:
        print(json.dumps({'event':'billing_collection_error','type':type(error).__name__}))
        # Preserve good amounts and their original timestamp if a later query fails.
        report = previous if previous and previous.get('accountId') == account else {
            'schemaVersion':1, 'status':'unavailable', 'accountId':account, 'scope':'account',
            'currency':'USD', 'period':{'start':start,'endExclusive':end}, 'collectedAt':None,
            'totals':None, 'services':[], 'daily':[], 'estimated':True}
        report.update(lastAttemptAt=stamp, collection={'status':'error'},
                      plan=plan or report.get('plan'), planUnavailable=plan_error is not None)
    report['nextCheckAt'] = datetime.datetime.combine(today+datetime.timedelta(days=1), datetime.time(0,15), datetime.timezone.utc).isoformat()
    storage.put_object(Bucket=bucket, Key=KEY, Body=json.dumps(report).encode(),
                       ContentType='application/json', ServerSideEncryption='AES256')
    return {'status':report['status'], 'collection':report['collection']}
