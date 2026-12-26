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

def status(state, fleet):
    readings = []
    if state.get('status') in ['starting','running'] and fleet:
        try:
            response = functions.invoke(FunctionName=os.environ['ROUTER_FUNCTION'], Payload=json.dumps({'__labProbe': True}).encode())
            if response.get('FunctionError'): raise RuntimeError('Probe function failed')
            readings = json.loads(response['Payload'].read()).get('nodes', [])
        except Exception:
            readings = []
    nodes = []
    for i in fleet:
        probe = next((r for r in readings if r['zone'] == i['Placement']['AvailabilityZone']), {})
        nodes.append({'instanceId':i['InstanceId'], 'zone':i['Placement']['AvailabilityZone'], 'region':REGION,
                      'state':i['State']['Name'], 'healthy':probe.get('healthy') if i['State']['Name']=='running' else False,
                      'latencyMs':probe.get('latencyMs'), 'memoryMiB':probe.get('memoryMiB'),
                      'checkedAt':probe.get('checkedAt')})
    return {'status':state.get('status','off'), 'deadline':state.get('deadline'), 'startedAt':state.get('startedAt'),
            'fault':state.get('fault'), 'lastError':state.get('lastError'), 'nodes':nodes,
            'databaseFailover':False, 'shutdownMinutes':240}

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

def handler(event, context):
    now = int(time.time())
    current = table.get_item(Key={'pk':'session'}, ConsistentRead=True).get('Item', {})
    current = json.loads(json.dumps(current, default=lambda n: int(n)))
    state = {k:v for k,v in current.items() if k!='pk'}
    action = event.get('action', 'tick')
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
                '__labTraffic':True,'zone':zone,'count':count,'unavailableZones':excluded}).encode())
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
        state = save({'status':'starting', 'startedAt':now, 'deadline':now+14400, 'fault':None}, current)
        return status(state, fleet)
    if action == 'stop':
        state = save({**state, 'status':'stopping', 'fault':None}, current)
        return status(state, fleet)
    if action == 'fault':
        if state.get('status')!='running' or now>=int(state.get('deadline',0)): raise ValueError('Start a running session first')
        target = event.get('instanceId')
        health = status(state, fleet)
        if target not in [n['instanceId'] for n in health['nodes']]: raise ValueError('Unknown lab server')
        if not any(n['instanceId']!=target and n['healthy'] for n in health['nodes']): raise ValueError('Another healthy server is required')
        if state.get('fault'): raise ValueError('Restore the existing fault first')
        state = save({**state, 'fault':{'instanceId':target,'restoreAt':min(now+120,int(state['deadline']))}}, current)
        ec2.stop_instances(InstanceIds=[target])
        return status(state,fleet)
    if action == 'restore':
        fault = state.get('fault')
        if fault and state.get('status')=='running' and now<int(state.get('deadline',0)):
            target=next((i for i in fleet if i['InstanceId']==fault['instanceId']),None)
            if target and target['State']['Name']=='stopped': ec2.start_instances(InstanceIds=[target['InstanceId']])
            elif target and target['State']['Name']=='stopping': return status(state,fleet)
            state=save({**state,'fault':None},current)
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
            fault=state.get('fault')
            for i in fleet:
                if i['State']['Name']=='stopped' and (not fault or i['InstanceId']!=fault['instanceId'] or now>=int(fault['restoreAt'])):
                    ec2.start_instances(InstanceIds=[i['InstanceId']])
            if fault and now>=int(fault['restoreAt']) and any(i['InstanceId']==fault['instanceId'] and i['State']['Name']=='running' for i in fleet):
                state={**state,'fault':None}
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
