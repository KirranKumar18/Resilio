import json, base64
from pathlib import Path

region='ap-south-1'; account='509466247363'; vpc='vpc-0ea3e6c713419f024'
bucket='resilio-store-sitebucket-fsonys1m3qsm'
def ref(name): return {'Ref':name}
def att(name,key): return {'Fn::GetAtt':[name,key]}
def resource(kind,props,why):
 return {'Type':kind,'Metadata':{'com.aws.cloudformation.Context':{'why':why,'must':'Resilio phase 1 only; preserve shared database and existing Lambda URLs.'}},'Properties':props}
def statement(actions,arn='*',**extra):return {'Effect':'Allow','Action':actions,'Resource':arn,**extra}
def role(service,statements):return resource('AWS::IAM::Role',{'AssumeRolePolicyDocument':{'Version':'2012-10-17','Statement':[{'Effect':'Allow','Principal':{'Service':service},'Action':'sts:AssumeRole'}]},'Policies':[{'PolicyName':'ResilioPhase1','PolicyDocument':{'Version':'2012-10-17','Statement':statements}}]},'Dedicated service role with scoped mutations.')

controller=Path('infra/lab-controller.py').read_text(encoding='utf-8')
c={'AWSTemplateFormatVersion':'2010-09-09','Description':'Resilio Mumbai lab controller: durable four-hour sessions, minute watchdog, authenticated through the existing monitoring API. No database replication.', 'Resources':{}}
r=c['Resources']
r['Sessions']=resource('AWS::DynamoDB::Table',{'BillingMode':'PAY_PER_REQUEST','AttributeDefinitions':[{'AttributeName':'pk','AttributeType':'S'}],'KeySchema':[{'AttributeName':'pk','KeyType':'HASH'}],'SSESpecification':{'SSEEnabled':True}},'Keep deadline independent of laptop and app server failures.')
r['Sessions']['DeletionPolicy']='Retain';r['Sessions']['UpdateReplacePolicy']='Retain'
r['Log']=resource('AWS::Logs::LogGroup',{'LogGroupName':'/aws/lambda/resilio-lab-controller','RetentionInDays':14},'Bounded retention for watchdog diagnostics.')
r['Role']=role('lambda.amazonaws.com',[
 statement(['logs:CreateLogStream','logs:PutLogEvents'],f'arn:aws:logs:{region}:{account}:log-group:/aws/lambda/resilio-lab-controller:*'),
 statement(['dynamodb:GetItem','dynamodb:PutItem'],att('Sessions','Arn')),
 statement(['ec2:DescribeInstances']),
 statement(['ec2:StartInstances','ec2:StopInstances'],f'arn:aws:ec2:{region}:{account}:instance/*',Condition={'StringEquals':{'ec2:ResourceTag/resilio:lab':'resilio-phase1'}}),
 statement(['rds:DescribeDBInstances'],f'arn:aws:rds:{region}:{account}:db:resilio-demo-postgres'),
 statement(['rds:StartDBInstance','rds:StopDBInstance'],f'arn:aws:rds:{region}:{account}:db:resilio-demo-postgres'),
 statement(['lambda:InvokeFunction'],f'arn:aws:lambda:{region}:{account}:function:resilio-demo-api')])
r['Controller']=resource('AWS::Lambda::Function',{'FunctionName':'resilio-lab-controller','Runtime':'python3.13','Handler':'index.handler','MemorySize':128,'Timeout':30,'Role':att('Role','Arn'),'Environment':{'Variables':{'SESSION_TABLE':ref('Sessions'),'DATABASE_ID':'resilio-demo-postgres','ROUTER_FUNCTION':'resilio-demo-api'}},'Code':{'ZipFile':controller}},'Only IAM callers; four-hour deadline cannot be extended by repeating Start.')
r['Controller']['DependsOn']='Log'
r['Tick']=resource('AWS::Events::Rule',{'ScheduleExpression':'rate(1 minute)','State':'ENABLED','Targets':[{'Arn':att('Controller','Arn'),'Id':'Watchdog','Input':'{"action":"tick"}','RetryPolicy':{'MaximumRetryAttempts':2}}]},'Retry shutdown every minute until EC2 and RDS are stopped.')
r['TickPermission']=resource('AWS::Lambda::Permission',{'Action':'lambda:InvokeFunction','FunctionName':ref('Controller'),'Principal':'events.amazonaws.com','SourceArn':att('Tick','Arn')},'Only this scheduled rule can invoke via EventBridge.')
r['HttpApi']=resource('AWS::ApiGatewayV2::Api',{'Name':'resilio-public','ProtocolType':'HTTP'},'Public HTTPS API Gateway to the existing router; no idle load-balancer charge.')
r['Integration']=resource('AWS::ApiGatewayV2::Integration',{'ApiId':ref('HttpApi'),'IntegrationType':'AWS_PROXY','IntegrationUri':f'arn:aws:lambda:{region}:{account}:function:resilio-demo-api','PayloadFormatVersion':'2.0','TimeoutInMillis':20000},'Router forwards to healthy private EC2 app copies.')
r['Route']=resource('AWS::ApiGatewayV2::Route',{'ApiId':ref('HttpApi'),'RouteKey':'$default','Target':{'Fn::Join':['',['integrations/',ref('Integration')]]}},'Forward website and API routes without a domain requirement.')
r['Stage']=resource('AWS::ApiGatewayV2::Stage',{'ApiId':ref('HttpApi'),'StageName':'$default','AutoDeploy':True,'DefaultRouteSettings':{'ThrottlingBurstLimit':20,'ThrottlingRateLimit':10}},'Bound public demo request rate.')
r['GatewayPermission']=resource('AWS::Lambda::Permission',{'Action':'lambda:InvokeFunction','FunctionName':'resilio-demo-api','Principal':'apigateway.amazonaws.com','SourceArn':{'Fn::Sub':f'arn:aws:execute-api:{region}:{account}:${{HttpApi}}/*'}},'Invocation permission scoped to this public API.')
c['Outputs']={'Controller':{'Value':ref('Controller')},'SessionTable':{'Value':ref('Sessions')},'PublicApi':{'Value':att('HttpApi','ApiEndpoint')}}
Path('infra/phase1-control.json').write_text(json.dumps(c,indent=2),encoding='utf-8')

t={'AWSTemplateFormatVersion':'2010-09-09','Description':'Two Resilio Docker app servers in Mumbai AZ a and b. Shared private PostgreSQL. No SSH, public app ingress, database failover or managed Kubernetes. Controller deployed before servers.', 'Resources':{}}
r=t['Resources'];tags=[{'Key':'resilio:lab','Value':'resilio-phase1'}]
r['Gateway']=resource('AWS::EC2::InternetGateway',{'Tags':tags},'Outbound package/image downloads without a billed NAT gateway.')
r['Attach']=resource('AWS::EC2::VPCGatewayAttachment',{'VpcId':vpc,'InternetGatewayId':ref('Gateway')},'Attach outbound gateway to existing VPC without changing DB subnet routes.')
r['Routes']=resource('AWS::EC2::RouteTable',{'VpcId':vpc,'Tags':tags},'Dedicated app subnet routes; isolated DB subnets remain isolated.')
r['InternetRoute']=resource('AWS::EC2::Route',{'RouteTableId':ref('Routes'),'DestinationCidrBlock':'0.0.0.0/0','GatewayId':ref('Gateway')},'Internet egress for management; ingress still security-group restricted.');r['InternetRoute']['DependsOn']='Attach'
r['AppSG']=resource('AWS::EC2::SecurityGroup',{'GroupDescription':'Private Resilio app traffic only from existing router Lambda','VpcId':vpc,'SecurityGroupIngress':[{'IpProtocol':'tcp','FromPort':3001,'ToPort':3001,'SourceSecurityGroupId':'sg-09f4db83071a70913'}],'Tags':tags},'No public HTTP/SSH port; router is the only app ingress source.')
r['DBIngress']=resource('AWS::EC2::SecurityGroupIngress',{'GroupId':'sg-010496da9bb450d02','IpProtocol':'tcp','FromPort':5432,'ToPort':5432,'SourceSecurityGroupId':ref('AppSG')},'Permit app instances to reach existing private database only.')
r['InstanceRole']=role('ec2.amazonaws.com',[
 statement('s3:GetObject',f'arn:aws:s3:::{bucket}/deploy/resilio-cloud-v1.tar.gz'),
 statement('rds-db:connect',f'arn:aws:rds-db:{region}:{account}:dbuser:db-6UYK5JHJPERIR4EECN54FY2YQY/resilio_app')])
r['InstanceRole']['Properties']['ManagedPolicyArns']=['arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore']
r['Profile']=resource('AWS::IAM::InstanceProfile',{'Roles':[ref('InstanceRole')]},'Short-lived instance credentials; no access keys in user data or images.')
for suffix,zone,cidr,ip in [('A','ap-south-1a','10.42.11.0/24','10.42.11.10'),('B','ap-south-1b','10.42.12.0/24','10.42.12.10')]:
 r['Subnet'+suffix]=resource('AWS::EC2::Subnet',{'VpcId':vpc,'AvailabilityZone':zone,'CidrBlock':cidr,'MapPublicIpOnLaunch':True,'Tags':tags},'Separate real Availability Zone; only outbound public connectivity.')
 r['Route'+suffix]=resource('AWS::EC2::SubnetRouteTableAssociation',{'SubnetId':ref('Subnet'+suffix),'RouteTableId':ref('Routes')},'Keep app egress separate from RDS subnet routing.')
 script=f'''#!/bin/bash
set -euxo pipefail
dnf install -y docker awscli-2
systemctl enable --now docker
aws s3 cp s3://{bucket}/deploy/resilio-cloud-v1.tar.gz /opt/resilio-image.tar.gz --region {region}
docker load -i /opt/resilio-image.tar.gz
TOKEN=$(curl --fail -s -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token)
NODE_ID=$(curl --fail -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/instance-id)
docker run -d --name resilio --restart unless-stopped --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true -p 3001:3001 -e DB_AUTH=iam -e AWS_REGION={region} -e PGHOST=resilio-demo-postgres.cn8i0o286duz.ap-south-1.rds.amazonaws.com -e PGDATABASE=resilio -e PGUSER=resilio_app -e NODE_ID=$NODE_ID -e NODE_AZ={zone} resilio-cloud:1.0.0
'''
 r['Server'+suffix]=resource('AWS::EC2::Instance',{'ImageId':'ami-0960c2f9139091f16','InstanceType':'t3.small','IamInstanceProfile':ref('Profile'),'NetworkInterfaces':[{'DeviceIndex':'0','AssociatePublicIpAddress':True,'SubnetId':ref('Subnet'+suffix),'PrivateIpAddress':ip,'GroupSet':[ref('AppSG')]}],'CreditSpecification':{'CPUCredits':'standard'},'MetadataOptions':{'HttpTokens':'required','HttpPutResponseHopLimit':2},'BlockDeviceMappings':[{'DeviceName':'/dev/xvda','Ebs':{'VolumeSize':20,'VolumeType':'gp3','Encrypted':True,'DeleteOnTermination':True}}],'UserData':base64.b64encode(script.encode()).decode(),'Tags':tags+[{'Key':'Name','Value':'resilio-cloud-'+suffix.lower()}]},'Docker app server; root disk retained across Stop/Start; database stays separate.')
 r['Server'+suffix]['DependsOn']=['InternetRoute','Route'+suffix,'DBIngress']
t['Outputs']={'ServerA':{'Value':ref('ServerA')},'ServerB':{'Value':ref('ServerB')}}
Path('infra/phase1-servers.json').write_text(json.dumps(t,indent=2),encoding='utf-8')
print('Wrote controller and two-AZ server templates. No AWS resources created.')
