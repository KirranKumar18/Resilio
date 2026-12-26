"""Deploy the approved recovery-only release from an authenticated AWS environment."""
import json
from pathlib import Path
import boto3

REGION = 'ap-south-1'
ACCOUNT = '509466247363'
BUCKET = 'resilio-store-sitebucket-fsonys1m3qsm'
DATABASE = 'resilio-demo-postgres'
PACKAGES = {
    'resilio-demo-api': ('site', '0fx3quftgwpBDyVdFFH+haxe+iiU8gnbv/5LBAs+Aak='),
    'resilio-lab-controller': ('controller', '6+7q0AfKkDqNhv9Yh4eYxWoemLE2ahRDRxFXvSjRWdc='),
    'resilio-monitor-api': ('monitor', 'ztcBMkmiU9VgI3jFnYMqGN2N6zQPQCa4GG0bU2+WkoA='),
}


def main():
    session = boto3.Session(region_name=REGION)
    if session.client('sts').get_caller_identity()['Account'] != ACCOUNT:
        raise RuntimeError('Unexpected AWS account; no changes made.')
    s3 = session.client('s3')
    for suffix, _ in PACKAGES.values():
        s3.head_object(Bucket=BUCKET, Key=f'deploy/database-recovery-v2-{suffix}.zip', ExpectedBucketOwner=ACCOUNT)
    iam = session.client('iam')
    functions = session.client('lambda')
    dbs = session.client('rds')
    source = dbs.describe_db_instances(DBInstanceIdentifier=DATABASE)['DBInstances'][0]
    if source['DBInstanceStatus'] != 'available':
        raise RuntimeError('Start the existing Resilio lab before database recovery deployment.')
    root = Path(__file__).resolve().parents[1]
    policy_file = root / 'infra' / 'database-recovery-policies.json'
    policies = json.loads(policy_file.read_text(encoding='utf-8'))
    for function, key, policy_name in [('resilio-lab-controller','controller','ResilioDatabaseRecovery'),
                                       ('resilio-demo-api','router','ResilioRecoveryProbe')]:
        role = functions.get_function_configuration(FunctionName=function)['Role'].split('/')[-1]
        iam.put_role_policy(RoleName=role, PolicyName=policy_name, PolicyDocument=json.dumps(policies[key]))
        print(f'Applied approved recovery-only policy {policy_name} to {role}.', flush=True)
    for name, (suffix, expected) in PACKAGES.items():
        config = functions.get_function_configuration(FunctionName=name)
        if config['CodeSha256'] != expected:
            functions.update_function_code(FunctionName=name, S3Bucket=BUCKET, S3Key=f'deploy/database-recovery-v2-{suffix}.zip', Publish=False)
            functions.get_waiter('function_updated_v2').wait(FunctionName=name)
        config = functions.get_function_configuration(FunctionName=name)
        if config['CodeSha256'] != expected or config['LastUpdateStatus'] != 'Successful':
            raise RuntimeError(f'{name} deployment checksum or status did not match.')
        print(f'{name}: verified', flush=True)
    # The owner password is retrieved only inside AWS and never printed or saved to disk.
    secret = json.loads(session.client('secretsmanager').get_secret_value(SecretId=source['MasterUserSecret']['SecretArn'])['SecretString'])
    response = functions.invoke(FunctionName='resilio-demo-api', Payload=json.dumps({
        '__dbRecovery':True, 'action':'setup','username':secret['username'],'password':secret['password'],
    }).encode())
    # Do not print the raw result or any credential in the event.
    payload = json.loads(response['Payload'].read())
    if response.get('FunctionError') or not payload.get('ready'):
        raise RuntimeError('Database marker schema setup failed. Check the router logs for the error code.')
    print('Database marker schema and read-only verifier are ready.', flush=True)


if __name__ == '__main__':
    main()
