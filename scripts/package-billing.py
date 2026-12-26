"""Build billing/monitor Lambda archives and their matching reference templates."""
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root=Path(__file__).resolve().parents[1]
deploy=root/'.deploy';deploy.mkdir(exist_ok=True)
for name,source in [('billing-collector','billing-collector.py'),('monitor-api','monitor-api.py')]:
    with ZipFile(deploy/(name+'.zip'),'w',ZIP_DEFLATED) as archive:
        archive.write(root/'infra'/source,'index.py')

bucket='resilio-store-sitebucket-fsonys1m3qsm'
account='509466247363';region='ap-south-1'
policy={'Version':'2012-10-17','Statement':[
    {'Effect':'Allow','Action':['ce:GetCostAndUsage','freetier:GetAccountPlanState'],'Resource':'*'},
    {'Effect':'Allow','Action':['s3:GetObject','s3:PutObject'],'Resource':[f'arn:aws:s3:::{bucket}/monitoring/billing.json',f'arn:aws:s3:::{bucket}/monitoring/billing-lock.json']},
    {'Effect':'Allow','Action':['logs:CreateLogStream','logs:PutLogEvents'],'Resource':f'arn:aws:logs:{region}:{account}:log-group:/aws/lambda/resilio-billing-collector:*'}]}
(deploy/'billing-role-policy.json').write_text(json.dumps(policy,indent=2),encoding='utf-8')
trust={'Version':'2012-10-17','Statement':[{'Effect':'Allow','Principal':{'Service':'lambda.amazonaws.com'},'Action':'sts:AssumeRole'}]}
template={'AWSTemplateFormatVersion':'2010-09-09','Description':'Reference: Resilio daily account billing snapshot. Live provisioning uses direct AWS APIs.',
    'Resources':{
      'Log':{'Type':'AWS::Logs::LogGroup','Properties':{'LogGroupName':'/aws/lambda/resilio-billing-collector','RetentionInDays':14}},
      'Role':{'Type':'AWS::IAM::Role','Properties':{'RoleName':'resilio-billing-collector','AssumeRolePolicyDocument':trust,'Policies':[{'PolicyName':'ReadAccountBillingWriteSnapshot','PolicyDocument':policy}]}},
      'Collector':{'Type':'AWS::Lambda::Function','DependsOn':'Log','Properties':{
          'FunctionName':'resilio-billing-collector','Runtime':'python3.13','Architectures':['arm64'],'Handler':'index.handler',
          'MemorySize':128,'Timeout':60,'Role':{'Fn::GetAtt':['Role','Arn']},
          'Environment':{'Variables':{'ACCOUNT_ID':account,'BILLING_BUCKET':bucket}},
          'Code':{'ZipFile':(root/'infra/billing-collector.py').read_text(encoding='utf-8')}}},
      'Daily':{'Type':'AWS::Events::Rule','Properties':{'Name':'resilio-billing-daily','ScheduleExpression':'cron(15 0 * * ? *)','State':'ENABLED',
           'Targets':[{'Id':'DailyBilling','Arn':{'Fn::GetAtt':['Collector','Arn']},'Input':'{}','RetryPolicy':{'MaximumRetryAttempts':2,'MaximumEventAgeInSeconds':3600}}]}},
      'Permission':{'Type':'AWS::Lambda::Permission','Properties':{'FunctionName':{'Ref':'Collector'},'Action':'lambda:InvokeFunction','Principal':'events.amazonaws.com','SourceArn':{'Fn::GetAtt':['Daily','Arn']}}}}}
for resource in template['Resources'].values():
    resource['Metadata']={'com.aws.cloudformation.Context':{'why':'Collect only this account billing once daily; dashboard refresh reads saved data.','must':'No billing changes, payments, account conversion or public collector endpoint.'}}
(root/'infra/billing-stack.json').write_text(json.dumps(template,indent=2),encoding='utf-8')
monitor_path=root/'infra/monitor-stack.json'
monitor=json.loads(monitor_path.read_text(encoding='utf-8'))
monitor['Description']='Authenticated Resilio monitoring, saved billing and bounded lab controls'
statements=monitor['Resources']['Role']['Properties']['Policies'][0]['PolicyDocument']['Statement']
read={'Effect':'Allow','Action':'s3:GetObject','Resource':f'arn:aws:s3:::{bucket}/monitoring/billing.json'}
if read not in statements:statements.append(read)
for resource in monitor['Resources'].values():
    if resource['Type']=='AWS::Lambda::Function':
        resource['Properties']['Code']['ZipFile']=(root/'infra/monitor-api.py').read_text(encoding='utf-8')
monitor_path.write_text(json.dumps(monitor,indent=2),encoding='utf-8')
print('Packaged billing collector and monitoring API; updated reference templates.')
