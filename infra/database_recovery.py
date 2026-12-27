"""Durable RDS drills. The only database that may be deleted is an owned test restore."""
import datetime
import json
import time
import uuid

KEY = 'database-recovery'
RESTORE_ID = 'resilio-pitr-test'
PURPOSE = 'resilio-pitr-test'
TERMINAL = {'complete', 'failed'}


class Recovery:
    def __init__(self, rds, table, functions, database_id, router, session):
        self.rds, self.table, self.functions = rds, table, functions
        self.database_id, self.router, self.session = database_id, router, session

    def read(self):
        return json.loads(json.dumps(self.table.get_item(Key={'pk': KEY}, ConsistentRead=True).get('Item', {}), default=int))

    def save(self, previous, **changes):
        job = {**previous, **changes, 'pk': KEY, 'version': previous.get('version', 0) + 1}
        args = {'Item': job}
        if previous:
            args.update(ConditionExpression='#v = :v', ExpressionAttributeNames={'#v':'version'},
                        ExpressionAttributeValues={':v':previous['version']})
        else:
            args['ConditionExpression'] = 'attribute_not_exists(pk)'
        self.table.put_item(**args)
        return job

    def describe(self, identifier):
        try:
            return self.rds.describe_db_instances(DBInstanceIdentifier=identifier)['DBInstances'][0]
        except self.rds.exceptions.DBInstanceNotFoundFault:
            return None

    def invoke(self, action, **params):
        result = self.functions.invoke(FunctionName=self.router, Payload=json.dumps({'__dbRecovery':True,'action':action,**params}).encode())
        if result.get('FunctionError'):
            raise RuntimeError('Database verification query failed')
        return json.loads(result['Payload'].read())

    def status(self):
        db = self.describe(self.database_id)
        job = self.read()
        return {'session':self.session.get('status','off'), 'database':{
            'status':db['DBInstanceStatus'], 'id':self.database_id, 'primaryZone':db.get('AvailabilityZone'),
            'standbyZone':db.get('SecondaryAvailabilityZone'), 'multiAz':bool(db.get('MultiAZ')),
            'managedCredentials':bool(db.get('MasterUserSecret')),
            'backupDays':db.get('BackupRetentionPeriod',0),
            'latestRestoreAt':int(db['LatestRestorableTime'].timestamp()) if db.get('LatestRestorableTime') else None,
        } if db else None, 'job':{k:v for k,v in job.items() if k not in ['pk','version']} or None}

    def start(self, kind, checkout=False):
        now = int(time.time())
        db = self.describe(self.database_id)
        job = self.read()
        if job and job.get('phase') not in TERMINAL:
            raise ValueError('Another database recovery exercise is in progress.')
        if self.session.get('status') != 'running' or now + 300 > int(self.session.get('deadline', 0)) or self.session.get('fault'):
            raise ValueError('Start a healthy lab session with at least five minutes remaining.')
        if not db or db['DBInstanceStatus'] != 'available':
            raise ValueError('The source database must be available.')
        if kind == 'failover' and not db.get('MultiAZ'):
            raise ValueError('Multi-AZ is not enabled for this database.')
        if kind == 'pitr' and not db.get('BackupRetentionPeriod'):
            raise ValueError('Automated backups are not enabled.')
        if kind == 'pitr' and self.describe(RESTORE_ID):
            raise ValueError('The reserved recovery test database already exists. Resolve its ownership before retrying.')
        if kind == 'pitr':
            try:
                if not self.invoke('check').get('ready'): raise RuntimeError('Recovery marker missing')
            except Exception:
                raise ValueError('The recovery marker table is not ready. Complete its database setup first.')
        # New test replaces the prior result only after its temporary database has been removed.
        fresh = {'id':str(uuid.uuid4()), 'kind':kind, 'phase':'preparing', 'startedAt':now,
                 'originalZone':db.get('AvailabilityZone'), 'error':None, 'finishedAt':None,
                 'restoreAt':None, 'recoveredMarker':None, 'markerRemoved':None, 'restoreStatus':None,
                 'recoveredZone':None, 'recoverySeconds':None, 'cleanupComplete':False,
                 'restoreRequested':False, 'restoreStartedAt':None, 'failoverStartedAt':None, 'attempts':0, 'claimUntil':0}
        if checkout:
            fresh['checkoutRequested'] = True
        # Keep the version for optimistic locking, but never inherit a previous
        # checkout request, verification receipt or completion flag.
        self.save({'version': job['version']} if job else {}, **fresh)
        return self.status()

    def belongs(self, db, job):
        tags = {item['Key']:item['Value'] for item in db.get('TagList', [])}
        return db.get('DBInstanceIdentifier') == RESTORE_ID and tags.get('resilio:purpose') == PURPOSE and tags.get('resilio:recovery-id') == job['id']

    def tick(self):
        job = self.read()
        if not job or job.get('phase') in TERMINAL:
            return
        now = int(time.time())
        # Persist a short claim before acting; duplicate scheduler invocations cannot run the same step.
        if job.get('claimUntil',0) > now:
            return
        job = self.save(job, claimUntil=now+40)
        try:
            if job['kind'] == 'failover':
                self.failover(job, now)
            else:
                self.pitr(job, now)
        except Exception as error:
            print(json.dumps({'event':'database_recovery_error','phase':job['phase'],'type':type(error).__name__}))
            latest = self.read()
            if latest.get('id') != job.get('id'): return
            job = latest
            attempts = job.get('attempts',0)+1
            # A restore request may have been accepted despite a lost response; always inspect its target on retry.
            phase = job['phase']
            if attempts >= 5 and phase != 'cleanup':
                phase = 'cleanup' if job['kind']=='pitr' and job.get('restoreRequested') else 'failed'
            self.save(job, phase=phase, attempts=attempts, error=f'{type(error).__name__} during {job["phase"]}', claimUntil=0)

    def advance(self, job, **changes):
        return self.save(job, claimUntil=0, attempts=0, **changes)

    def failover(self, job, now):
        db = self.describe(self.database_id)
        if job['phase']=='preparing':
            if self.session.get('status')!='running' or not db.get('MultiAZ'):
                return self.advance(job, phase='failed', error='Active Multi-AZ session required.')
            # Save before reboot. Never submit a second reboot after an ambiguous API response.
            job = self.save(job, phase='failing-over', failoverStartedAt=now)
            self.rds.reboot_db_instance(DBInstanceIdentifier=self.database_id, ForceFailover=True)
            self.advance(job)
            return
        if db['DBInstanceStatus']=='available' and db.get('AvailabilityZone') != job['originalZone']:
            if self.invoke('probe').get('connected'):
                return self.advance(job, phase='complete', recoveredZone=db['AvailabilityZone'],
                                    finishedAt=now, recoverySeconds=now-(job.get('failoverStartedAt') or job['startedAt']), error=None)
        if now-job['startedAt'] > 900:
            return self.advance(job, phase='failed', error='Failover was not verified within 15 minutes.', finishedAt=now)
        self.advance(job)

    def pitr(self, job, now):
        phase = job['phase']
        if phase in ['preparing','waiting-backup'] and (self.session.get('status')!='running' or now>=self.session.get('deadline',0)):
            return self.advance(job, phase='failed', error='Lab session ended before the restore started.', finishedAt=now)
        if phase == 'preparing':
            marker = self.invoke('prepare', id=job['id'])
            return self.advance(job, phase='waiting-backup', restoreAt=int(marker['restoreAt']), error=None)
        if phase == 'waiting-backup':
            db = self.describe(self.database_id)
            latest = db.get('LatestRestorableTime')
            if now-job['startedAt']>1800:
                return self.advance(job, phase='failed', error='The backup did not reach the test point within 30 minutes.', finishedAt=now)
            if not latest or latest.timestamp()<job['restoreAt'] or now<=job['restoreAt']:
                return self.advance(job)
            erased = self.invoke('erase', id=job['id'])
            if not erased.get('markerRemoved'): raise RuntimeError('Test marker removal not verified')
            return self.advance(job, phase='restoring', markerRemoved=True, restoreRequested=False)
        if phase == 'restoring':
            clone = self.describe(RESTORE_ID)
            if not clone:
                if now-job['startedAt']>3600:
                    return self.advance(job, phase='failed', error='Restore did not start within the exercise limit.', finishedAt=now)
                db = self.describe(self.database_id)
                # Durable flag is saved before making the AWS creation request; the next tick inspects the target.
                job = self.save(job, restoreRequested=True, restoreStatus='requested', restoreStartedAt=job.get('restoreStartedAt') or now)
                self.rds.restore_db_instance_to_point_in_time(SourceDBInstanceIdentifier=self.database_id,
                    TargetDBInstanceIdentifier=RESTORE_ID, RestoreTime=datetime.datetime.fromtimestamp(job['restoreAt'],datetime.timezone.utc),
                    DBInstanceClass=db['DBInstanceClass'], DBSubnetGroupName=db['DBSubnetGroup']['DBSubnetGroupName'],
                    VpcSecurityGroupIds=[sg['VpcSecurityGroupId'] for sg in db['VpcSecurityGroups']],
                    AvailabilityZone='ap-south-1b' if db.get('AvailabilityZone')=='ap-south-1a' else 'ap-south-1a',
                    MultiAZ=False, PubliclyAccessible=False, EnableIAMDatabaseAuthentication=True, DeletionProtection=False,
                    Tags=[{'Key':'resilio:purpose','Value':PURPOSE},{'Key':'resilio:recovery-id','Value':job['id']}])
                self.advance(job)
                return
            if not self.belongs(clone, job):
                return self.advance(job, phase='failed', error='Reserved restore identifier belongs to another resource.')
            if clone['DBInstanceStatus']=='available':
                return self.advance(job, phase='verifying', restoreStatus='available')
            if now-job['startedAt']>3600:
                return self.advance(job, phase='cleanup', error='Restore exceeded one hour.', restoreStatus=clone['DBInstanceStatus'])
            return self.advance(job, restoreStatus=clone['DBInstanceStatus'])
        if phase == 'verifying':
            clone = self.describe(RESTORE_ID)
            if not clone or not self.belongs(clone,job):
                return self.advance(job, phase='failed', error='Restored database ownership could not be verified.')
            evidence = self.invoke('verify', id=job['id'], host=clone['Endpoint']['Address'])
            recovered = bool(evidence.get('restoredMarkerPresent'))
            next_phase = 'checkout' if recovered and job.get('checkoutRequested') else 'cleanup'
            return self.advance(job, phase=next_phase, recoveredMarker=recovered, recoveredZone=clone.get('AvailabilityZone'),
                                checkoutStartedAt=now if next_phase == 'checkout' else None,
                                recoverySeconds=now-(job.get('restoreStartedAt') or job['startedAt']), error=None if recovered else 'Restored database did not contain the test marker.')
        if phase == 'checkout':
            clone = self.describe(RESTORE_ID)
            if not clone or not self.belongs(clone, job):
                return self.advance(job, phase='failed', error='Recovery copy ownership could not be verified.')
            if clone['DBInstanceStatus'] != 'available' or clone.get('AvailabilityZone') == job['originalZone']:
                return self.advance(job, phase='cleanup', error='Checkout requires an available restore in the other zone.')
            if now - job['checkoutStartedAt'] > 900:
                return self.advance(job, phase='cleanup', error='Checkout did not receive access to the recovery copy in time.')
            evidence = self.invoke('checkout', id=job['id'], host=clone['Endpoint']['Address'])
            if evidence.get('accessPending'):
                return self.advance(job, checkoutAccessPending=True)
            passed = (evidence.get('status') in [200, 201] and evidence.get('orderId') and
                      all(evidence.get(key) is True for key in ['persisted', 'retryVerified', 'primaryUnaffected']))
            return self.advance(job, phase='cleanup', checkoutAccessPending=False, checkoutVerified=bool(passed),
                                checkoutOrderId=evidence.get('orderId') if passed else None,
                                error=None if passed else 'Checkout could not confirm a single test order on the recovered database.')
        if phase == 'cleanup':
            clone = self.describe(RESTORE_ID)
            if not clone:
                passed = job.get('recoveredMarker') and job.get('markerRemoved') and (
                    not job.get('checkoutRequested') or job.get('checkoutVerified'))
                return self.advance(job, phase='complete' if passed else 'failed',
                                    cleanupComplete=True, finishedAt=now, restoreStatus='removed')
            if not self.belongs(clone,job):
                return self.advance(job, phase='failed', error='Recovery copy ownership could not be verified; no deletion performed.')
            if clone['DBInstanceStatus'] in ['available','failed','incompatible-restore','incompatible-parameters','stopped']:
                self.rds.delete_db_instance(DBInstanceIdentifier=RESTORE_ID, SkipFinalSnapshot=True, DeleteAutomatedBackups=True)
            self.advance(job, restoreStatus=clone['DBInstanceStatus'])
