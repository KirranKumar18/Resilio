"""IAM-invoked lab controller. No Function URL; dashboard API authenticates callers."""
import concurrent.futures
import datetime
import json
import os
import time
import uuid
import boto3
from database_recovery import Recovery

REGION = 'ap-south-1'
LAB = 'resilio-phase1'
ec2 = boto3.client('ec2', region_name=REGION)
rds = boto3.client('rds', region_name=REGION)
functions = boto3.client('lambda', region_name=REGION)
table = boto3.resource('dynamodb', region_name=REGION).Table(os.environ['SESSION_TABLE'])

def instances():
    response = ec2.describe_instances(Filters=[{'Name': 'tag:resilio:lab', 'Values': [LAB]},
                                              {'Name': 'instance-state-name', 'Values': ['pending','running','stopping','stopped']}])
    return [i for r in response['Reservations'] for i in r['Instances']]

def save(state, previous):
    state['version'] = previous.get('version', 0) + 1
    args = {'Item': {'pk': 'session', **state}}
    if previous:
        args.update(ConditionExpression='#v=:v', ExpressionAttributeNames={'#v':'version'}, ExpressionAttributeValues={':v':previous['version']})
    else:
        args['ConditionExpression'] = 'attribute_not_exists(pk)'
    table.put_item(**args)
    return state

def status(state, fleet, database=False):
    readings = []
    sql = {}
    if state.get('status') in ['starting','running'] and (fleet or database):
        try:
            response = functions.invoke(FunctionName=os.environ['ROUTER_FUNCTION'], Payload=json.dumps({'__labProbe': True, 'database':database}).encode())
            if response.get('FunctionError'): raise RuntimeError('Probe function failed')
            snapshot = json.loads(response['Payload'].read())
            readings = snapshot.get('nodes', [])
            sql = snapshot.get('database') or {}
        except Exception:
            readings = []
    nodes = []
    for i in fleet:
        probe = next((r for r in readings if r['zone'] == i['Placement']['AvailabilityZone']), {})
        nodes.append({'instanceId':i['InstanceId'], 'zone':i['Placement']['AvailabilityZone'], 'region':REGION,
                      'state':i['State']['Name'], 'healthy':probe.get('healthy') if i['State']['Name']=='running' else False,
                      'latencyMs':probe.get('latencyMs'), 'memoryMiB':probe.get('memoryMiB'),
                      'signal':probe.get('signal'), 'checkedAt':probe.get('checkedAt')})
    return {'status':state.get('status','off'), 'deadline':state.get('deadline'), 'startedAt':state.get('startedAt'),
            'fault':state.get('fault'), 'lastError':state.get('lastError'), 'nodes':nodes,
            'watch':state.get('watch'), 'history':state.get('history', []), 'sql':sql,
            'databaseFailover':False, 'shutdownMinutes':240}

def watch_session(state, fleet, now, recovery):
    """One bounded snapshot per scheduled tick. Never restart running nodes on ambiguous signals."""
    fault = state.get('fault')
    prior = state.get('watch') or {}
    findings = {}
    def flag(key, title, action):
        findings[key] = {'title':title, 'action':action}
    db = None
    try:
        db = recovery.describe(recovery.database_id)
    except Exception:
        pass
    db_state = db.get('DBInstanceStatus') if db else 'unknown'
    report = status(state, fleet, database=db_state == 'available')
    sql = report['sql']
    if db_state != 'available':
        action = 'Check RDS events. Keep the primary intact and verify SQL before resuming traffic.'
        if db_state == 'stopped' and now + 600 < state['deadline']:
            try:
                rds.start_db_instance(DBInstanceIdentifier=recovery.database_id)
                action = 'Start requested for the existing primary. Waiting for SQL readiness.'
            except Exception:
                action = 'Start failed. Check RDS events and permissions. The watchdog will retry.'
        flag('database', 'RDS · ' + db_state, action)
    if not sql.get('connected'):
        flag('sql', 'PostgreSQL · ' + sql.get('reason', 'unconfirmed'), 'Check the direct SQL probe before changing servers or promoting a copy.')
    else:
        if sql.get('readonly'):
            flag('readonly', 'PostgreSQL is read-only', 'Keep writes on hold. Verify the active writer and permissions.')
        if sql.get('capacity') and sql['connections'] >= .8 * sql['capacity']:
            flag('connections', 'Connection usage ≥ 80%', 'Pause test traffic and inspect idle sessions and pool sizes.')
        if sql.get('blocked'):
            flag('locks', 'Queries waiting on locks', 'Inspect blocking transactions before cancelling anything.')
        if sql.get('slow'):
            flag('slow', 'Active queries over 3 seconds', 'Reduce load and inspect query plans.')
        previous = prior.get('deadlocks')
        if previous is not None and sql.get('deadlocks', 0) > previous:
            flag('deadlock', 'New PostgreSQL deadlocks', 'Review transaction order and retry only aborted operations.')
    if db and db.get('BackupRetentionPeriod') == 0:
        flag('backup', 'Automated backups disabled', 'Do not run deletion drills. Review the backup policy.')
    elif db and db_state == 'available' and db.get('BackupRetentionPeriod') and now - state.get('startedAt',now) > 1200:
        latest = db.get('LatestRestorableTime')
        if not latest or now - latest.timestamp() > 1200:
            flag('backup', 'Restore point missing or over 20 minutes old', 'Check backup progress before relying on a restore.')
    for zone in ('ap-south-1a','ap-south-1b'):
        group = [n for n in report['nodes'] if n['zone']==zone]
        if len(group) != 1:
            flag(zone, zone + ' · unexpected server count', 'Check inventory and lab tags before replacing a server.')
            continue
        node = group[0]
        demo = fault and fault['instanceId']==node['instanceId']
        waiting = demo and now < fault['restoreAt']
        if node['healthy'] is True and not waiting:
            if demo:
                state = {**state, 'fault':None}
            if (node.get('latencyMs') or 0) >= 1500:
                flag(zone+'-latency', zone + ' · slow readiness check', 'Reduce traffic and compare server and database latency.')
            continue
        reason = node['state'] if node['state']!='running' else node.get('signal') or 'probe unconfirmed'
        action = 'Waiting for readiness. Check application and database health before intervening.'
        if waiting:
            action = 'Timed server drill. Recovery starts at the saved deadline.'
        elif node['state']=='stopped':
            try:
                ec2.start_instances(InstanceIds=[node['instanceId']])
                action = 'Start requested. Waiting for the application and database check.'
            except Exception:
                action = 'Start failed. The watchdog will retry while the session is active.'
        flag(zone, zone + ' · ' + reason, action)
    history = state.get('history', [])
    old = prior.get('findings', {})
    for key, finding in findings.items():
        finding['since'] = old.get(key, {}).get('since', now)
    for key, finding in old.items():
        if key not in findings:
            # Missing telemetry must never close an incident as recovered.
            if ((key in ('locks','slow','connections','readonly','deadlock') and not sql.get('connected'))
                    or (key=='backup' and (not db or db_state!='available'))
                    or (key.endswith('-latency') and key[:-8] in findings)
                    or (key=='database' and not sql.get('connected'))):
                findings[key] = {**finding, 'action':'Waiting for a fresh confirming reading.'}
            else:
                history = [{**finding,'ended':now}, *history][:20]
    return {**state, 'history':history, 'watch':{'at':now, 'database':db_state, 'sql':sql,
            'deadlocks':sql.get('deadlocks',prior.get('deadlocks')), 'findings':findings}}

def stop_resources(state, fleet):
    errors = []
    running = [i['InstanceId'] for i in fleet if i['State']['Name'] in ['pending','running']]
    if running:
        try: ec2.stop_instances(InstanceIds=running)
        except Exception as e: errors.append(type(e).__name__)
    # Wait until all application instances have stopped before stopping their shared DB.
    if any(i['State']['Name'] in ['pending','running','stopping'] for i in fleet):
        return {**state, 'status':'stopping', 'lastError':', '.join(errors) or None}
    try:
        db = rds.describe_db_instances(DBInstanceIdentifier=os.environ['DATABASE_ID'])['DBInstances'][0]
        if db['DBInstanceStatus'] == 'available':
            rds.stop_db_instance(DBInstanceIdentifier=os.environ['DATABASE_ID'])
            return {**state, 'status':'stopping'}
        if db['DBInstanceStatus'] == 'stopped':
            return {**state, 'status':'off', 'lastError':None}
    except Exception as e: errors.append(type(e).__name__)
    return {**state, 'status':'stopping', 'lastError':', '.join(errors) or None}

def start_resources(state, fleet):
    db = rds.describe_db_instances(DBInstanceIdentifier=os.environ['DATABASE_ID'])['DBInstances'][0]
    if db['DBInstanceStatus']=='stopped':
        rds.start_db_instance(DBInstanceIdentifier=os.environ['DATABASE_ID'])
        return state
    if db['DBInstanceStatus']!='available': return state
    stopped = [i['InstanceId'] for i in fleet if i['State']['Name']=='stopped']
    if stopped: ec2.start_instances(InstanceIds=stopped)
    if len(fleet)==2 and all(i['State']['Name']=='running' for i in fleet):
        health = status(state, fleet)
        if all(n['healthy'] for n in health['nodes']): return {**state, 'status':'running'}
    return state

def experiment(event, state, now):
    live = event['mode'] == 'live'
    if live:
        if state.get('status') != 'running' or now + 30 >= state.get('deadline',0):
            return {'error':'Live reads need an active session. Choose isolated data or start Nodes & traffic.'}
        watch = state.get('watch') or {}
        if state.get('fault') or now - watch.get('at',0) >= 150 or watch.get('findings') or not watch.get('sql',{}).get('connected'):
            return {'error':'Wait for a fresh healthy watchdog check or use isolated data.'}
        lease = uuid.uuid4().hex
        try:
            table.put_item(Item={'pk':'traffic-lease','token':lease,'expiresAt':now+30},
                           ConditionExpression='attribute_not_exists(pk) OR expiresAt <= :now',
                           ExpressionAttributeValues={':now':now})
        except Exception:
            return {'error':'Live traffic lease unavailable. Wait for the current test to finish.'}
    try:
        began = time.monotonic()
        payload = {k:event[k] for k in ('action','mode','zone','fault','traceId')}
        response = functions.invoke(FunctionName=os.environ['ROUTER_FUNCTION'],
                                    Payload=json.dumps({'__experiment':True,**payload}).encode())
        body = json.loads(response['Payload'].read())
        if response.get('FunctionError') or body.get('traceId') != payload['traceId']:
            return {'error':'Experiment unavailable. No result was confirmed.'}
        body['controllerMs'] = round((time.monotonic()-began)*1000, 2)
        print(json.dumps({'event':'lab_controller','traceId':payload['traceId'],'ms':body['controllerMs']}))
        return body
    finally:
        if live:
            try:
                table.put_item(Item={'pk':'traffic-lease','token':lease,'expiresAt':int(time.time())},
                               ConditionExpression='#token = :token',ExpressionAttributeNames={'#token':'token'},
                               ExpressionAttributeValues={':token':lease})
            except Exception:
                print(json.dumps({'event':'traffic_lease_release_error'}))

def handler(event, context):
    now = int(time.time())
    current = table.get_item(Key={'pk':'session'}, ConsistentRead=True).get('Item', {})
    current = json.loads(json.dumps(current, default=lambda n: int(n)))
    state = {k:v for k,v in current.items() if k!='pk'}
    action = event.get('action', 'tick')
    if action == 'trace':
        return experiment(event, state, now)
    if action == 'drill':
        payload = {'__drill': True, 'scenario':event.get('scenario'), 'zone':event.get('zone')}
        result = functions.invoke(FunctionName=os.environ['ROUTER_FUNCTION'], Payload=json.dumps(payload).encode())
        if result.get('FunctionError'): raise RuntimeError('Drill failed')
        return json.loads(result['Payload'].read())
    recovery = Recovery(rds, table, functions, os.environ['DATABASE_ID'], os.environ['ROUTER_FUNCTION'], state)
    if action == 'db-status': return recovery.status()
    if action in ['db-failover','db-pitr','db-checkout']:
        try:
            return recovery.start('failover' if action == 'db-failover' else 'pitr', checkout=action == 'db-checkout')
        except ValueError as error:
            return {'error':str(error), 'statusCode':409}
    fleet = instances()
    if action == 'status': return status(state, fleet)
    if action == 'traffic':
        zone, count = event.get('zone'), event.get('count')
        if type(count) is not int or not 1 <= count <= 20 or zone not in ['ap-south-1a', 'ap-south-1b']:
            raise ValueError('Invalid zone or request count')
        limits = {k:event[k] for k in ['rate','concurrency'] if k in event}
        if any(type(limits.get(k,1)) is not int or not 1 <= limits.get(k,1) <= limit
               for k,limit in [('rate',20),('concurrency',4)]) or count > limits.get('rate',20):
            raise ValueError('Invalid traffic limits')
        watch = state.get('watch') or {}
        if watch and (now - watch['at'] >= 150 or
                      {'database','sql','connections','readonly','slow','locks'} & watch['findings'].keys()):
            raise ValueError('Check watchdog before applying load')
        if state.get('status') != 'running' or now + 15 >= int(state.get('deadline', 0)):
            raise ValueError('An active session is required')
        fault_target = (state.get('fault') or {}).get('instanceId')
        running_zones = {i['Placement']['AvailabilityZone'] for i in fleet
                         if i['State']['Name'] == 'running' and i['InstanceId'] != fault_target}
        excluded = [z for z in ['ap-south-1a', 'ap-south-1b'] if z not in running_zones]
        if len(excluded) == 2: raise ValueError('Both servers are unavailable')
        # A separate short-lived lease serializes batches without blocking failure or shutdown actions.
        lease = uuid.uuid4().hex
        table.put_item(Item={'pk':'traffic-lease','token':lease,'expiresAt':now+30},
                       ConditionExpression='attribute_not_exists(pk) OR expiresAt <= :now',
                       ExpressionAttributeValues={':now':now})
        try:
            result = functions.invoke(FunctionName=os.environ['ROUTER_FUNCTION'], Payload=json.dumps({
                '__labTraffic':True,'zone':zone,'count':count,'unavailableZones':excluded,**limits}).encode())
            if result.get('FunctionError'): raise RuntimeError('Traffic test failed')
            return json.loads(result['Payload'].read())
        finally:
            try:
                table.put_item(Item={'pk':'traffic-lease','token':lease,'expiresAt':int(time.time())},
                               ConditionExpression='#token = :token', ExpressionAttributeNames={'#token':'token'},
                               ExpressionAttributeValues={':token':lease})
            except Exception as e:
                print(json.dumps({'event':'traffic_lease_release_error','type':type(e).__name__}))
    if action == 'start':
        if state.get('status') in ['starting','running','stopping']:
            # Repeat requests never extend an active deadline or race shutdown.
            return status(state, fleet)
        state = save({'status':'starting', 'startedAt':now, 'deadline':now+14400, 'fault':None, 'history':state.get('history',[])}, current)
        return status(state, fleet)
    if action == 'stop':
        state = save({**state, 'status':'stopping', 'fault':None}, current)
        return status(state, fleet)
    if action == 'fault':
        if state.get('status')!='running' or now>=int(state.get('deadline',0)): raise ValueError('Start a running session first')
        target = event.get('instanceId')
        health = status(state, fleet)
        if target not in [n['instanceId'] for n in health['nodes'] if n['healthy']]: raise ValueError('Unknown or unhealthy lab server')
        if recovery.read().get('phase') not in [None,'complete','failed']: raise ValueError('Database drill active')
        if not any(n['instanceId']!=target and n['healthy'] for n in health['nodes']): raise ValueError('Another healthy server is required')
        if state.get('fault'): raise ValueError('Restore the existing fault first')
        state = save({**state, 'fault':{'instanceId':target,'restoreAt':min(now+120,int(state['deadline']))}}, current)
        ec2.stop_instances(InstanceIds=[target])
        return status(state,fleet)
    if action == 'restore':
        fault = state.get('fault')
        if fault and state.get('status')=='running' and now<int(state.get('deadline',0)):
            target=next((i for i in fleet if i['InstanceId']==fault['instanceId']),None)
            state=save({**state,'fault':{**fault,'restoreAt':now}},current)
            if target and target['State']['Name']=='stopped': ec2.start_instances(InstanceIds=[target['InstanceId']])
        return status(state,fleet)
    if action != 'tick': raise ValueError('Unsupported lab action')
    if not state:
        # Safe before the first session: unknown live lab instances must not run indefinitely.
        if fleet: state=save({'status':'stopping','deadline':now,'fault':None},current);current={'pk':'session',**state}
        else: return {'status':'off'}
    if state.get('status') in ['starting','running'] and now>=int(state.get('deadline',0)):
        state={**state,'status':'stopping','fault':None}
    try:
        if state.get('status')=='stopping': state=stop_resources(state,fleet)
        elif state.get('status')=='starting': state=start_resources(state,fleet)
        elif state.get('status')=='running':
            state=watch_session(state,fleet,now,recovery)
        elif state.get('status')=='off':
            # Also enforce stop after RDS's automatic restart following seven stopped days.
            state=stop_resources(state,fleet)
        save(state,current)
    except Exception as e:
        print(json.dumps({'event':'lab_watchdog_error','type':type(e).__name__}))
        raise
    # The ordinary shutdown watchdog has priority. Recovery retains its own durable state.
    try:
        recovery.session = state
        recovery.tick()
    except Exception as e: print(json.dumps({'event':'database_recovery_tick_error','type':type(e).__name__}))
    return {'status':state.get('status'),'deadline':state.get('deadline')}
