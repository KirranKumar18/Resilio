"""Return only sanitized management activity for the fixed Resilio inventory."""
import datetime as dt
import json
import re
import time
import boto3

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
REGION = 'ap-south-1'
INVENTORY = {
    'ec2': {'i-04f83bc29838d15c3':'Server A', 'i-05a21659039b1fd6a':'Server B'},
    'rds': {'resilio-demo-postgres':'Primary database', 'resilio-pitr-test':'Recovery copy'},
    'lambda': {'resilio-demo-api':'Storefront router', 'resilio-monitor-api':'Monitoring API',
               'resilio-lab-controller':'Lab controller'},
}
ROLES = {'resilio-phase1-controller':'Lab controller', 'resilio-monitor-Role-MjHV22DY8hTs':'Monitoring API',
         'resilio-demo-ApiRole-5ZcL8ICw0gDh':'Storefront router'}
_cache = {}

def summarize(item):
    source = item.get('EventSource', '')
    service = source.split('.')[0]
    if service not in INVENTORY or source != service+'.amazonaws.com':
        return None
    raw = json.loads(item['CloudTrailEvent'])
    if raw.get('awsRegion') != REGION or raw.get('readOnly') in (True,'true'):
        return None
    params = raw.get('requestParameters') or {}
    if not isinstance(params,dict):
        params = {}
    keys = [r.get('ResourceName') for r in item.get('Resources',[]) if isinstance(r,dict)]
    if service == 'lambda':
        keys.append(params.get('functionName'))
    elif service == 'rds':
        keys.extend(v for k,v in params.items() if k.lower() in (
            'dbinstanceidentifier','sourcedbinstanceidentifier','targetdbinstanceidentifier'))
    else:
        instances = params.get('instancesSet') or {}
        if isinstance(instances,dict):
            keys.extend(i.get('instanceId') for i in instances.get('items') or [] if isinstance(i,dict))
    targets = set()
    for key in keys:
        if not isinstance(key,str):
            continue
        if key.startswith('arn:'):
            prefix = 'arn:aws:'+service+':ap-south-1:509466247363:'+{'ec2':'instance/','lambda':'function:','rds':'db:'}[service]
            if not key.startswith(prefix):
                continue
            key = key[len(prefix):].split(':')[0]
        if key in INVENTORY[service]:
            targets.add(INVENTORY[service][key])
    if not targets:
        return None
    identity = raw.get('userIdentity') or {}
    issuer = ((identity.get('sessionContext') or {}).get('sessionIssuer') or {})
    actor = ROLES.get(issuer.get('userName')) or {
        'Root':'Root account','IAMUser':'IAM user','AssumedRole':'Assumed role',
        'AWSService':'AWS service','IdentityCenterUser':'Identity Center user','FederatedUser':'Federated user'
    }.get(identity.get('type'),'Other identity')
    name = item.get('EventName','')
    if not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{0,99}',name):
        return None
    return {'id':item['EventId'], 'time':item['EventTime'].isoformat(), 'action':name,
            'service':service, 'targets':sorted(targets), 'actor':actor,
            'failed':bool(raw.get('errorCode') or raw.get('errorMessage'))}

def history(day='', now=None):
    now = now or dt.datetime.now(dt.timezone.utc)
    start = now - dt.timedelta(days=1)
    end = now
    if day:
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}',day):
            raise ValueError('Invalid date')
        start = dt.datetime.combine(dt.date.fromisoformat(day),dt.time(),tzinfo=IST)
        end = min(now,start+dt.timedelta(days=1)-dt.timedelta(microseconds=1))
        if start>now or end<=now-dt.timedelta(days=90):
            raise ValueError('Date outside history')
        start = max(start,now-dt.timedelta(days=90))
    if day in _cache and time.monotonic()-_cache[day][0]<60:
        return _cache[day][1]
    client = boto3.client('cloudtrail',region_name=REGION)
    args = {'LookupAttributes':[{'AttributeKey':'ReadOnly','AttributeValue':'false'}],
            'StartTime':start,'EndTime':end,'MaxResults':50}
    matched = {}
    skipped = 0
    for page_no in range(8):
        if page_no:
            time.sleep(.55)
        page = client.lookup_events(**args)
        for item in page.get('Events',[]):
            try:
                row = summarize(item)
                if row:
                    matched[row['id']] = row
            except (ValueError,KeyError,TypeError,AttributeError):
                skipped += 1
        if not page.get('NextToken'):
            break
        args['NextToken'] = page['NextToken']
    result = {'events':sorted(matched.values(),key=lambda x:x['time'],reverse=True),
              'partial':bool(page.get('NextToken') or skipped),'checkedAt':now.isoformat(),
              'start':start.isoformat(),'end':end.isoformat()}
    if len(_cache)>=8:
        _cache.clear()
    _cache[day]=(time.monotonic(),result)
    return result
