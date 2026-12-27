"""Authenticated monitoring, saved billing and bounded cloud lab controls."""
import datetime
import hmac
import json
import os
import time
import uuid
import urllib.request
import boto3
from concurrent.futures import ThreadPoolExecutor

cw = boto3.client('cloudwatch')
cache = None
cache_at = 0
attempts = {}
storage = boto3.client('s3')

def cluster_snapshot():
    try:
        item = storage.get_object(Bucket=os.environ['SNAPSHOT_BUCKET'], Key='monitoring/cluster.json')
        snapshot = json.loads(item['Body'].read())
        age = (datetime.datetime.now(datetime.timezone.utc) - datetime.datetime.fromisoformat(snapshot['observedAt'])).total_seconds()
        snapshot['stale'] = age > 180 or age < -60
        return snapshot
    except storage.exceptions.NoSuchKey:
        return None
    except Exception:
        return {'name': 'resilio', 'unavailable': True}

def save_cluster(event, origin):
    global cache
    headers = {k.lower(): v for k, v in event.get('headers', {}).items()}
    if not hmac.compare_digest(headers.get('authorization', '').removeprefix('Bearer '), os.environ['CLUSTER_REPORT_TOKEN']):
        return reply(401, {'error': 'Unauthorized reporter.'}, origin)
    try:
        raw = event.get('body', '')
        if event.get('isBase64Encoded'):
            import base64
            raw = base64.b64decode(raw).decode()
        if len(raw) > 131072:
            raise ValueError('Report too large')
        body = json.loads(raw)
        assert body['name'] == 'resilio' and len(body['nodes']) <= 50 and len(body['pods']) <= 500
        def text(value):
            assert isinstance(value, str) and len(value) <= 250
            return value
        nodes = []
        for n in body['nodes']:
            assert isinstance(n['ready'], bool)
            nodes.append({k: text(n[k]) for k in ['name', 'role', 'cpu', 'memory', 'version']} |
                         {'ready': n['ready'], 'pressures': [text(p) for p in n['pressures'][:10]]})
        pods = []
        for p in body['pods']:
            assert isinstance(p['ready'], bool) and isinstance(p['restarts'], int) and p['restarts'] >= 0
            pods.append({k: text(p[k]) for k in ['name', 'node', 'phase', 'component']} |
                        {'ready': p['ready'], 'restarts': p['restarts']})
        snapshot = {'name': 'resilio', 'source': 'kind', 'observedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'nodes': nodes, 'pods': pods}
        storage.put_object(Bucket=os.environ['SNAPSHOT_BUCKET'], Key='monitoring/cluster.json', Body=json.dumps(snapshot).encode(), ContentType='application/json', ServerSideEncryption='AES256')
        cache = None
        return reply(200, {'saved': True}, origin)
    except (ValueError, TypeError, KeyError, AssertionError):
        return reply(400, {'error': 'Invalid cluster report.'}, origin)


def reply(status, body, origin):
    headers = {'content-type': 'application/json', 'cache-control': 'no-store',
               'x-content-type-options': 'nosniff', 'vary': 'Origin'}
    allowed = os.environ['ALLOWED_ORIGINS'].split(',')
    if origin in allowed:
        headers['access-control-allow-origin'] = origin
        headers['access-control-allow-headers'] = 'authorization,content-type'
        headers['access-control-allow-methods'] = 'GET,POST,OPTIONS'
    return {'statusCode': status, 'headers': headers, 'body': json.dumps(body)}


def health():
    started = time.monotonic()
    # A failed router or unreachable EC2 node gives no direct evidence about PostgreSQL.
    result = {'website': 'unavailable', 'api': 'unavailable', 'database': 'unconfirmed'}
    def website_check():
        try:
            with urllib.request.urlopen(os.environ['WEBSITE'].rstrip('/') + '/', timeout=15) as r:
                return r.status == 200 and 'text/html' in r.headers.get('content-type', '')
        except Exception:
            return False
    def api_check():
        try:
            with urllib.request.urlopen(os.environ['WEBSITE'].rstrip('/') + '/api/health', timeout=15) as r:
                return r.status == 200 and json.load(r).get('database') == 'connected'
        except Exception:
            return False
    with ThreadPoolExecutor(max_workers=2) as executor:
        web = executor.submit(website_check)
        api = executor.submit(api_check)
        if web.result():
            result['website'] = 'healthy'
        if api.result():
            result['api'] = 'healthy'
            result['database'] = 'healthy'
    return result, round((time.monotonic() - started) * 1000, 1)


def collect():
    now = datetime.datetime.now(datetime.timezone.utc)
    definitions = [
        ('requests', 'App requests', 'requests', 'AWS/Lambda', 'Invocations', 'FunctionName', 'resilio-demo-api', 'Sum', 1),
        ('errors', 'API server errors', 'errors', 'ResilioDemo', 'Api5xx', None, None, 'Sum', 1),
        ('latency', 'App execution time', 'ms', 'AWS/Lambda', 'Duration', 'FunctionName', 'resilio-demo-api', 'Average', 1),
        ('render', 'Client render completion', 'ms', 'ResilioDemo', 'ClientRenderCompletion', None, None, 'Average', 1),
        ('cpu', 'Database CPU', '%', 'AWS/RDS', 'CPUUtilization', 'DBInstanceIdentifier', 'resilio-demo-postgres', 'Average', 1),
        ('memory', 'Database free memory', 'MiB', 'AWS/RDS', 'FreeableMemory', 'DBInstanceIdentifier', 'resilio-demo-postgres', 'Average', 1048576),
        ('connections', 'Database connections', 'connections', 'AWS/RDS', 'DatabaseConnections', 'DBInstanceIdentifier', 'resilio-demo-postgres', 'Average', 1),
        ('storage', 'Database free storage', 'GiB', 'AWS/RDS', 'FreeStorageSpace', 'DBInstanceIdentifier', 'resilio-demo-postgres', 'Average', 1073741824),
    ]
    queries = []
    for id, label, unit, ns, name, dim, resource, stat, scale in definitions:
        metric = {'Namespace': ns, 'MetricName': name}
        if dim:
            metric['Dimensions'] = [{'Name': dim, 'Value': resource}]
        queries.append({'Id': id, 'MetricStat': {'Metric': metric, 'Period': 300, 'Stat': stat}, 'ReturnData': True})

    def read_metrics():
        params = {'MetricDataQueries': queries, 'StartTime': now - datetime.timedelta(hours=1),
                  'EndTime': now, 'ScanBy': 'TimestampAscending'}
        result = {}
        while True:
            page = cw.get_metric_data(**params)
            for item in page['MetricDataResults']:
                result.setdefault(item['Id'], []).extend(zip(item['Timestamps'], item['Values']))
            if not page.get('NextToken'):
                break
            params['NextToken'] = page['NextToken']
        return result

    def read_alarms():
        alarms = []
        for page in cw.get_paginator('describe_alarms').paginate(AlarmNamePrefix='resilio-'):
            for a in page['MetricAlarms']:
                alarms.append({'name': a['AlarmName'], 'state': a['StateValue'],
                               'reason': a['StateReason'], 'updatedAt': a['StateUpdatedTimestamp'].isoformat()})
        return alarms

    def read_history():
        events = []
        # The API does not filter history by prefix; filter the returned state changes here.
        params = {'HistoryItemType': 'StateUpdate', 'StartDate': now - datetime.timedelta(days=1), 'MaxRecords': 100}
        while True:
            page = cw.describe_alarm_history(**params)
            for item in page['AlarmHistoryItems']:
                if item['AlarmName'].startswith('resilio-'):
                    events.append({'time': item['Timestamp'].isoformat(), 'title': item['AlarmName'],
                                   'state': 'change', 'detail': item['HistorySummary']})
            if not page.get('NextToken'):
                break
            params['NextToken'] = page['NextToken']
        return sorted(events, key=lambda e: e['time'], reverse=True)[:20]

    with ThreadPoolExecutor(max_workers=4) as pool:
        metric_future = pool.submit(read_metrics)
        alarm_future = pool.submit(read_alarms)
        history_future = pool.submit(read_history)
        health_future = pool.submit(health)
        readings = metric_future.result()
        alarms = alarm_future.result()
        events = history_future.result()
        states, latency = health_future.result()
    metrics = []
    for id, label, unit, ns, name, dim, resource, stat, scale in definitions:
        points = sorted(readings.get(id, []), key=lambda p: p[0])
        value = (sum(p[1] for p in points) if stat == 'Sum' else points[-1][1]) / scale if points else None
        metrics.append({'id': id, 'label': label, 'unit': unit, 'value': value, 'periodSeconds': 300,
                        'points': [{'time': t.isoformat(), 'value': v / scale} for t, v in points]})
    return {'source': 'aws', 'collectedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
            'intervalSeconds': 300, 'windowMinutes': 60, 'health': states, 'latencyMs': latency,
            'metrics': metrics, 'alarms': alarms, 'events': events,
            'note': 'CloudWatch readings can lag by several minutes. Request counts include website and API Lambda invocations. Render completion is measured in the storefront browser. The memory and CPU readings describe PostgreSQL. No customer order data is returned.'}


TRAFFIC_METRICS = {'zoneA': 'ZoneARequests', 'zoneB': 'ZoneBRequests',
                   'rerouted': 'ReroutedRequests', 'failed': 'UnavailableRequests'}

def collect_traffic():
    now = datetime.datetime.now(datetime.timezone.utc)
    counts = {key: 0 for key in TRAFFIC_METRICS}
    try:
        logs = boto3.client('logs')
        params = {'logGroupName': '/aws/lambda/resilio-demo-api',
                  'startTime': int((now - datetime.timedelta(seconds=60)).timestamp() * 1000),
                  'endTime': int(now.timestamp() * 1000), 'filterPattern': '{ $.event = "resilio_traffic" }'}
        while True:
            page = logs.filter_log_events(**params)
            for item in page.get('events', []):
                entry = json.loads(item['message'])
                for key, metric in TRAFFIC_METRICS.items(): counts[key] += int(entry[metric])
            token = page.get('nextToken')
            if not token or token == params.get('nextToken'): break
            params['nextToken'] = token
        return {'counts':counts, 'source':'logs', 'windowSeconds':60, 'checkedAt':now.isoformat(), 'available':True}
    except Exception:
        # The existing metrics permission supplies a degraded view if log delivery or access is unavailable.
        queries = [{'Id':key.lower(), 'MetricStat':{'Metric':{'Namespace':'ResilioDemo','MetricName':name},
                    'Period':60,'Stat':'Sum'}, 'ReturnData':True} for key,name in TRAFFIC_METRICS.items()]
        result = cw.get_metric_data(MetricDataQueries=queries, StartTime=now-datetime.timedelta(minutes=5), EndTime=now)
        values = {item['Id']:item['Values'] for item in result.get('MetricDataResults', [])}
        return {'counts':{key:int(sum(values.get(key.lower(), []))) for key in TRAFFIC_METRICS},
                'source':'metrics', 'windowSeconds':300, 'checkedAt':now.isoformat(), 'available':any(values.values())}


def handler(event, context):
    global cache, cache_at
    headers = {k.lower(): v for k, v in event.get('headers', {}).items()}
    origin = headers.get('origin', '')
    method = event.get('requestContext', {}).get('http', {}).get('method')
    if method == 'OPTIONS':
        return reply(204, {}, origin)
    if method == 'POST' and event.get('rawPath') == '/api/cluster-report':
        return reply(410, {'error': 'Local Kubernetes reporting is paused.'}, origin)
    if method == 'GET' and event.get('rawPath') == '/api/cloudtrail':
        if not hmac.compare_digest(headers.get('authorization','').removeprefix('Bearer '), os.environ['DASHBOARD_TOKEN']):
            return reply(401, {'error':'The dashboard password is incorrect.'}, origin)
        params = event.get('queryStringParameters') or {}
        if set(params)-{'day'}:
            return reply(400, {'error':'Only a date filter is supported.'}, origin)
        try:
            from audit_history import history
            return reply(200, history(params.get('day','')), origin)
        except ValueError:
            return reply(400, {'error':'Choose a date within the last 90 days.'}, origin)
        except Exception as error:
            print(json.dumps({'event':'cloudtrail_lookup_error','type':type(error).__name__}))
            return reply(503, {'error':'CloudTrail history unavailable. Retry shortly or use the AWS console.'}, origin)
    if method == 'GET' and event.get('rawPath') == '/api/billing':
        if not hmac.compare_digest(headers.get('authorization', '').removeprefix('Bearer '), os.environ['DASHBOARD_TOKEN']):
            return reply(401, {'error': 'The dashboard password is incorrect.'}, origin)
        try:
            report = json.loads(storage.get_object(Bucket=os.environ['SNAPSHOT_BUCKET'], Key='monitoring/billing.json')['Body'].read())
            stamp = report.get('collectedAt')
            now = datetime.datetime.now(datetime.timezone.utc)
            age = (now-datetime.datetime.fromisoformat(stamp)).total_seconds() if stamp else None
            report['stale'] = (age is None or age > 129600 or age < -300
                               or report.get('collection', {}).get('status') == 'error'
                               or report.get('period', {}).get('start') != now.date().replace(day=1).isoformat())
            return reply(200, report, origin)
        except storage.exceptions.NoSuchKey:
            return reply(503, {'error':'The first AWS billing report has not arrived yet.'}, origin)
        except Exception as error:
            print(json.dumps({'event':'billing_read_error','type':type(error).__name__}))
            return reply(503, {'error':'Could not read the saved AWS billing report.'}, origin)
    if event.get('rawPath') == '/api/lab' and method in ['GET', 'POST']:
        if not hmac.compare_digest(headers.get('authorization', '').removeprefix('Bearer '), os.environ['DASHBOARD_TOKEN']):
            return reply(401, {'error': 'The dashboard password is incorrect.'}, origin)
        if not os.environ.get('LAB_FUNCTION'):
            return reply(503, {'error': 'The cloud lab has not been deployed.'}, origin)
        try:
            action = {'action': 'status'}
            if method == 'POST':
                raw = event.get('body', '')
                if event.get('isBase64Encoded'):
                    import base64
                    raw = base64.b64decode(raw).decode()
                if len(raw) > 2048 or not headers.get('content-type', '').startswith('application/json'):
                    return reply(400, {'error': 'Send a small JSON lab action.'}, origin)
                action = json.loads(raw)
                if not isinstance(action, dict) or action.get('action') not in ['start','stop','fault','restore','traffic','drill','trace']:
                    return reply(400, {'error': 'Unsupported lab action.'}, origin)
                if action['action'] == 'trace':
                    if (action.get('zone') not in ('ap-south-1a','ap-south-1b') or
                            action.get('mode') not in ('demo','live') or type(action.get('fault')) is not bool):
                        return reply(400, {'error':'Invalid experiment settings.'}, origin)
                    action = {k:action[k] for k in ('action','zone','mode','fault')}
                    action['traceId'] = uuid.uuid4().hex
                    began = time.monotonic()
                elif action['action'] == 'drill':
                    if action.get('zone') not in ['ap-south-1a', 'ap-south-1b'] or action.get('scenario') not in (
                            'crash','overload','bad-release','flapping','limited','timeout','reset','partition','blackout',
                            'deadlock','serialization','persistent','pool','read-only','full','switch','split-brain',
                            'lag','lost-ack','duplicate','conflict'):
                        return reply(400, {'error':'Unknown drill or zone.'}, origin)
                    action = {k:action[k] for k in ['action','scenario','zone']}
                elif action['action'] == 'traffic':
                    if action.get('zone') not in ['ap-south-1a', 'ap-south-1b'] or type(action.get('count')) is not int or not 1 <= action['count'] <= 20:
                        return reply(400, {'error': 'Choose a Mumbai zone and 1–20 requests.'}, origin)
                    if any(type(action.get(k, 1)) is not int or not 1 <= action.get(k, 1) <= limit
                           for k, limit in [('rate',20), ('concurrency',4)]):
                        return reply(400, {'error': 'Invalid traffic limits.'}, origin)
                    action = {k:action[k] for k in ['action','zone','count','rate','concurrency'] if k in action}
                else:
                    action = {k:v for k,v in action.items() if k in ['action','instanceId']}
            invocation = boto3.client('lambda').invoke(FunctionName=os.environ['LAB_FUNCTION'], Payload=json.dumps(action).encode())
            body = json.loads(invocation['Payload'].read())
            if invocation.get('FunctionError'):
                return reply(409, {'error': 'Lab action could not complete. Refresh health and try again; the AWS watchdog continues to enforce shutdown.'}, origin)
            if action['action'] == 'trace':
                if body.get('error'):
                    return reply(409, {'error':body['error']}, origin)
                if body.get('traceId') != action['traceId']:
                    return reply(502, {'error':'Experiment trace could not be verified.'}, origin)
                body['monitorMs'] = round((time.monotonic()-began)*1000, 2)
                print(json.dumps({'event':'lab_monitor','traceId':action['traceId'],'ms':body['monitorMs']}))
            return reply(200, body, origin)
        except (ValueError, TypeError):
            return reply(400, {'error': 'Invalid lab action.'}, origin)
        except Exception as e:
            print(json.dumps({'event':'lab_action_error','type':type(e).__name__}))
            return reply(503, {'error':'Could not reach the cloud lab controller.'}, origin)
    if method == 'GET' and event.get('rawPath') == '/api/traffic':
        if not hmac.compare_digest(headers.get('authorization', '').removeprefix('Bearer '), os.environ['DASHBOARD_TOKEN']):
            return reply(401, {'error': 'The dashboard password is incorrect.'}, origin)
        try:
            return reply(200, collect_traffic(), origin)
        except Exception as error:
            print(json.dumps({'event':'traffic_collection_error','type':type(error).__name__}))
            return reply(503, {'error':'Could not read recent traffic counts.'}, origin)
    if event.get('rawPath') == '/api/database-recovery' and method in ['GET','POST']:
        if not hmac.compare_digest(headers.get('authorization', '').removeprefix('Bearer '), os.environ['DASHBOARD_TOKEN']):
            return reply(401, {'error':'The dashboard password is incorrect.'}, origin)
        try:
            action = 'db-status'
            if method == 'POST':
                raw = event.get('body','')
                if event.get('isBase64Encoded'):
                    import base64
                    raw=base64.b64decode(raw).decode()
                if len(raw)>1024 or not headers.get('content-type','').startswith('application/json'):
                    return reply(400, {'error':'Send a small JSON recovery action.'}, origin)
                payload=json.loads(raw)
                if not isinstance(payload,dict) or payload.get('action') not in ['db-failover','db-pitr','db-checkout']:
                    return reply(400, {'error':'Unsupported recovery action.'}, origin)
                action=payload['action']
            result=boto3.client('lambda').invoke(FunctionName=os.environ['LAB_FUNCTION'],Payload=json.dumps({'action':action}).encode())
            body=json.loads(result['Payload'].read())
            if result.get('FunctionError'):
                return reply(503, {'error':'Database recovery controller is unavailable.'}, origin)
            return reply(body.pop('statusCode',200),body,origin)
        except (ValueError,TypeError):
            return reply(400, {'error':'Invalid recovery action.'}, origin)
        except Exception as error:
            print(json.dumps({'event':'database_recovery_api_error','type':type(error).__name__}))
            return reply(503, {'error':'Could not reach database recovery.'}, origin)
    if method != 'GET' or event.get('rawPath') != '/api/monitoring':
        return reply(404, {'error': 'Not found.'}, origin)
    ip = event.get('requestContext', {}).get('http', {}).get('sourceIp', 'unknown')
    bucket = int(time.time() // 60)
    if len(attempts) > 1000:
        attempts.clear()
    key = (ip, bucket)
    if attempts.get(key, 0) >= 15:
        return reply(429, {'error': 'Too many attempts. Wait one minute and try again.'}, origin)
    expected = os.environ['DASHBOARD_TOKEN']
    supplied = headers.get('authorization', '').removeprefix('Bearer ')
    if not hmac.compare_digest(expected, supplied):
        attempts[key] = attempts.get(key, 0) + 1
        return reply(401, {'error': 'The dashboard password is incorrect.'}, origin)
    try:
        if cache is None or time.time() - cache_at > 30:
            cache = collect()
            cache_at = time.time()
        return reply(200, cache, origin)
    except Exception as e:
        print(json.dumps({'event': 'monitor_collection_error', 'type': type(e).__name__}))
        return reply(503, {'error': 'Could not collect monitoring data. Please try again.'}, origin)
