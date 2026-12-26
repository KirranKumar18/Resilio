"""Build a beginner-friendly Word guide from verified project implementation."""
from pathlib import Path
import math, textwrap, json
from PIL import Image, ImageDraw, ImageFont
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'output' / 'documents'
ASSETS = ROOT / '.deploy' / 'guide-assets'
OUT.mkdir(parents=True, exist_ok=True); ASSETS.mkdir(parents=True, exist_ok=True)
INK='#182c3d'; TEAL='#176b7a'; GREEN='#16836a'; AMBER='#a86417'; MUTED='#607988'
FONTS=Path('C:/Windows/Fonts')
def font(size, bold=False): return ImageFont.truetype(str(FONTS / ('timesbd.ttf' if bold else 'times.ttf')), size)

class Diagram:
    def __init__(self, name, height=720):
        self.name=name; self.im=Image.new('RGB',(1800,height),'white'); self.d=ImageDraw.Draw(self.im)
    def box(self,x,y,w,h,title,detail='',fill='#edf5f6',color=TEAL):
        self.d.rounded_rectangle((x,y,x+w,y+h),radius=20,fill=fill,outline=color,width=3)
        lines=title.split('\n'); details=detail.split('\n') if detail else []
        lineh=48; detailh=40
        total=len(lines)*lineh+len(details)*detailh+(12 if details else 0)
        yy=y+(h-total)/2
        for line in lines:
            self.d.text((x+w/2,yy),line,font=font(42,True),fill=INK,anchor='mt'); yy+=lineh
        if details: yy+=12
        for line in details:
            self.d.text((x+w/2,yy),line,font=font(36),fill=MUTED,anchor='mt'); yy+=detailh
    def arrow(self,pts,label=None,pos=None,color=TEAL):
        self.d.line(pts,fill=color,width=5,joint='curve')
        a,b=pts[-2],pts[-1]; ang=math.atan2(b[1]-a[1],b[0]-a[0]); size=18
        self.d.polygon([b,(b[0]-size*math.cos(ang-.5),b[1]-size*math.sin(ang-.5)),(b[0]-size*math.cos(ang+.5),b[1]-size*math.sin(ang+.5))],fill=color)
        if label:
            px,py=pos or ((pts[0][0]+b[0])/2,(pts[0][1]+b[1])/2)
            bb=self.d.textbbox((px,py),label,font=font(32),anchor='mm');self.d.rectangle((bb[0]-10,bb[1]-5,bb[2]+10,bb[3]+5),fill='white'); self.d.text((px,py),label,font=font(32),fill=MUTED,anchor='mm')
    def note(self,text,y): self.d.text((900,y),text,font=font(34),fill=MUTED,anchor='mt')
    def save(self):
        p=ASSETS/(self.name+'.png');self.im.save(p);return p

diagrams={}
g=Diagram('aws',570)
g.box(30,110,390,180,'Customer browser','Website and checkout')
g.box(650,110,470,180,'AWS Lambda','React files + Node.js API')
g.box(1360,110,410,180,'RDS PostgreSQL','Products and demo orders')
g.arrow([(420,200),(650,200)],'HTTPS',(530,160));g.arrow([(1120,200),(1360,200)],'TLS',(1240,160))
g.box(650,380,470,115,'Private S3 bucket','Stores deployment packages',fill='#f4f6f8',color='#8398a5')
g.arrow([(885,380),(885,290)],'During deployment',(1070,335))
g.note('Public AWS deployment in Mumbai. S3 is not the live website host.',525); diagrams['aws']=g.save()

g=Diagram('local-nodes',940)
g.box(640,20,520,140,'Control-plane node','Coordinates the cluster')
g.box(30,320,550,205,'Worker node 1','Website copy A\nPostgreSQL with persistent storage')
g.box(1220,320,550,205,'Worker node 2','Website copy B')
g.arrow([(900,160),(900,240),(305,240),(305,320)])
g.arrow([(900,240),(1495,240),(1495,320)])
g.box(640,620,520,150,'Kubernetes Service','Routes traffic to ready copies')
g.arrow([(750,620),(305,620),(305,525)])
g.arrow([(1050,620),(1495,620),(1495,525)])
g.note('Your browser reaches the service at localhost:3003.',810)
g.note('All three nodes are Docker containers on ONE laptop.',865);diagrams['local-nodes']=g.save()

g=Diagram('order',620)
for x,t,sub in [(20,'Shopper chooses','Products and quantities'),(630,'API validates','Details and current prices'),(1240,'PostgreSQL saves','Order and retry key')]:g.box(x,40,540,180,t,sub)
g.arrow([(560,130),(630,130)]);g.arrow([(1170,130),(1240,130)])
g.box(630,360,540,160,'Receipt returns to browser','Simulated order; no payment')
g.arrow([(1510,220),(1510,440),(1170,440)])
g.note('A repeated request with the same key returns the same saved order.',560);diagrams['order']=g.save()

g=Diagram('delivery',650)
g.box(30,40,520,170,'Build application image','Website + API + dashboard')
g.box(640,40,520,170,'Create client ZIP','App image + PostgreSQL image\nCompose + scripts + instructions')
g.box(1250,40,520,170,'Client runs start script','Loads images and creates\nindependent passwords')
g.arrow([(550,125),(640,125)]);g.arrow([(1160,125),(1250,125)])
g.box(640,360,520,165,'Client environment starts','Database, initializer, application')
g.arrow([(1510,210),(1510,445),(1160,445)])
g.note('The ZIP contains software, not your live database or deployment passwords.',580);diagrams['delivery']=g.save()

g=Diagram('monitoring',900)
g.box(30,30,520,160,'AWS health + CloudWatch','API checks, metrics and alarms')
g.box(640,30,520,160,'Monitoring Lambda','Checks access; collects readings')
g.box(1250,350,520,180,'Your dashboard','Health, charts, node map, alerts')
g.arrow([(550,110),(640,110)])
g.arrow([(1160,110),(1510,110),(1510,350)],'AWS readings',(1510,240))
g.box(30,650,520,160,'Local Kubernetes API','Actual node and pod health')
g.box(640,650,520,160,'Reporter + private S3','Authenticated report each minute')
g.arrow([(550,730),(640,730)])
g.arrow([(1160,730),(1510,730),(1510,530)],'Local node readings',(1510,620))
g.note('The cloud dashboard combines two separately labelled deployments.',845);diagrams['monitoring']=g.save()

g=Diagram('fault-recovery',990)
g.box(590,20,620,140,'Choose a demo fault','API errors, slow responses, or copy hang')
g.box(590,245,620,150,'A real check detects the problem','Product API probe or pod readiness')
g.arrow([(900,160),(900,245)])
g.box(30,500,780,175,'Dashboard shows the fault','Alert and health status change\nCopy hang: amber graph, ready copies 2 to 1',fill='#fff5e7',color=AMBER)
g.box(990,500,780,175,'Kubernetes changes traffic routing','Copy hang: only the ready copy receives traffic\nAll-copy API errors are still an outage')
g.arrow([(750,395),(750,445),(420,445),(420,500)])
g.arrow([(1050,395),(1050,445),(1380,445),(1380,500)])
g.box(590,795,620,150,'Restore now or wait two minutes','Fault expires; readiness checks recover\nGraph returns to two ready copies',fill='#edf7f2',color=GREEN)
g.arrow([(420,675),(420,870),(590,870)])
g.arrow([(1380,675),(1380,870),(1210,870)])
diagrams['fault-recovery']=g.save()

doc=Document(); sec=doc.sections[0]
sec.page_width=Inches(8.5);sec.page_height=Inches(11)
sec.top_margin=sec.bottom_margin=sec.left_margin=sec.right_margin=Inches(1)
for name in ['Normal','Title','Subtitle','Heading 1','Heading 2','Caption','List Bullet','List Number','Header','Footer']:
    st=doc.styles[name];st.font.name='Times New Roman';st.font.color.rgb=RGBColor(0,0,0)
    rf=st.element.get_or_add_rPr().get_or_add_rFonts()
    for a in ['asciiTheme','hAnsiTheme','eastAsiaTheme','cstheme']:
        if qn('w:'+a) in rf.attrib:del rf.attrib[qn('w:'+a)]
    rf.set(qn('w:ascii'),'Times New Roman');rf.set(qn('w:hAnsi'),'Times New Roman')
normal=doc.styles['Normal'];normal.font.size=Pt(12);normal.paragraph_format.line_spacing=1.1;normal.paragraph_format.space_after=Pt(6)
for name,size in [('Title',19),('Heading 1',15),('Heading 2',13)]:
    st=doc.styles[name];st.font.size=Pt(size);st.font.bold=True;st.paragraph_format.space_before=Pt(12 if name!='Title' else 0);st.paragraph_format.space_after=Pt(6);st.paragraph_format.keep_with_next=True
doc.styles['Caption'].font.size=Pt(10)
for b in doc.styles['Title'].element.xpath('./w:pPr/w:pBdr/w:bottom'):b.set(qn('w:val'),'nil')
sec.header.paragraphs[0].text='Resilio project guide';sec.header.paragraphs[0].runs[0].font.size=Pt(10)
foot=sec.footer.paragraphs[0];foot.add_run('Implementation guide').font.size=Pt(10)
tab=OxmlElement('w:ptab')
for k,v in [('alignment','right'),('relativeTo','margin'),('leader','none')]:tab.set(qn('w:'+k),v)
foot.add_run()._r.append(tab);fld=OxmlElement('w:fldSimple');fld.set(qn('w:instr'),'PAGE');foot._p.append(fld)

def p(s): return doc.add_paragraph(s)
step_num=None
def h(s):
    global step_num
    step_num=None
    doc.add_heading(s,level=1)
def sub(s):doc.add_heading(s,level=2)
def bullet(s):doc.add_paragraph(s,'List Bullet')
def step(s):
    global step_num
    numbering=doc.part.numbering_part.element
    if step_num is None:
        base_id=doc.styles['List Number'].element.pPr.numPr.numId.val
        abstract=numbering.xpath(f'./w:num[@w:numId="{base_id}"]/w:abstractNumId')[0].get(qn('w:val'))
        step_num=max(int(n.get(qn('w:numId'))) for n in numbering.findall(qn('w:num')))+1
        num=OxmlElement('w:num');num.set(qn('w:numId'),str(step_num));ab=OxmlElement('w:abstractNumId');ab.set(qn('w:val'),abstract);num.append(ab)
        over=OxmlElement('w:lvlOverride');over.set(qn('w:ilvl'),'0');start=OxmlElement('w:startOverride');start.set(qn('w:val'),'1');over.append(start);num.append(over);numbering.append(num)
    para=doc.add_paragraph(s,'List Number');np=para._p.get_or_add_pPr().get_or_add_numPr();np.get_or_add_ilvl().val=0;np.get_or_add_numId().val=step_num
def figure(key,caption):
    x=doc.add_paragraph();x.paragraph_format.keep_with_next=True;x.add_run().add_picture(str(diagrams[key]),width=Inches(6.5))
    doc.add_paragraph(caption,'Caption')
def table(head,rows,widths=None):
    t=doc.add_table(rows=1,cols=len(head));t.alignment=WD_TABLE_ALIGNMENT.CENTER;t.autofit=False
    tw=t._tbl.tblPr.find(qn('w:tblW'));tw.set(qn('w:w'),'9360');tw.set(qn('w:type'),'dxa')
    if widths:
        for c,w in zip(t.columns,widths):c.width=Inches(w)
    for c,s in zip(t.rows[0].cells,head):c.text=s
    repeat=OxmlElement('w:tblHeader');t.rows[0]._tr.get_or_add_trPr().append(repeat)
    for row in rows:
        for c,s in zip(t.add_row().cells,row):c.text=s
    for i,row in enumerate(t.rows):
        no_split=OxmlElement('w:cantSplit');row._tr.get_or_add_trPr().append(no_split)
        for j,c in enumerate(row.cells):
            if widths: c.width=Inches(widths[j])
            c.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.TOP
            pr=c._tc.get_or_add_tcPr();sh=OxmlElement('w:shd');sh.set(qn('w:fill'),'E9EFF2' if i==0 else ('F8FAFB' if i%2==0 else 'FFFFFF'));pr.append(sh)
            borders=OxmlElement('w:tcBorders')
            for side in ['top','bottom','left','right']:
                b=OxmlElement('w:'+side);b.set(qn('w:val'),'single');b.set(qn('w:sz'),'4');b.set(qn('w:color'),'D9D9D9');borders.append(b)
            pr.append(borders)
            for para in c.paragraphs:
                para.paragraph_format.space_after=Pt(5);para.paragraph_format.space_before=Pt(4)
                if i==0: para.paragraph_format.keep_with_next=True
                for r in para.runs:r.font.size=Pt(11);r.font.bold=(i==0)
    return t
def link(label,url):
    para=doc.add_paragraph();hl=OxmlElement('w:hyperlink');hl.set(qn('r:id'),para.part.relate_to(url,'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',is_external=True));rr=OxmlElement('w:r');pr=OxmlElement('w:rPr');color=OxmlElement('w:color');color.set(qn('w:val'),'176B7A');pr.append(color);rr.append(pr);tt=OxmlElement('w:t');tt.text=label;rr.append(tt);hl.append(rr);para._p.append(hl)

doc.add_paragraph('Resilio: how the project works','Title')
p('A simple guide to what is implemented, how data moves, and how to demonstrate health detection.')
p('Resilio brings an e-commerce website and its monitoring into one project. A customer can browse products and create a demo order. You can see the website, API, database and local application copies in a dashboard, then introduce controlled faults to show detection and recovery.')
p('This guide describes the implemented code and saved verification records. It is not a promise of current uptime or a fresh billing estimate. The latest recorded fault tests are dated 21 December 2026. Password values are deliberately excluded so this document can be shared.')

h('1. What is already implemented')
table(['Part','What you can do'],[
('Shopping website','Browse eight seeded products, select variants and quantities, use a cart, enter checkout details and receive a demo-order receipt.'),
('API and PostgreSQL','Load products, validate orders, calculate prices on the server, save orders and handle duplicate retries.'),
('AWS deployment','Open the public website over HTTPS. Lambda runs the website/API and private RDS stores its data.'),
('Client Docker package','Run the website, API, dashboard and a fresh PostgreSQL database with Docker Compose.'),
('Local multi-node deployment','Run two website copies across two worker nodes, coordinated by a third control-plane node.'),
('Monitoring dashboard','View health, request/response charts, database readings, alerts, node placement and restart counts.'),
('Controlled fault demos','Cause API errors, slow responses or an unready website copy; watch detection, traffic routing and recovery.')],[1.65,4.85])
p('Checkout is simulated. There is no payment processing. The project is a working demonstration with useful safeguards, rather than a fully production-ready commerce platform.')

h('2. The three environments')
p('The same project is used in three different ways. They do not share one database, and changing the local demo does not move the AWS website onto Kubernetes.')
table(['Environment','Where it runs','Purpose'],[
('AWS website','AWS Lambda and Amazon RDS in Mumbai','Public website and cloud monitoring.'),
('Client package','Docker Compose on the recipient’s machine','Portable, independent installation without needing an AWS account.'),
('Multi-node demo','A local kind Kubernetes cluster inside Docker','Show website replicas, health checks and failure demonstrations.')],[1.4,2.25,2.85])
p('Think of these as three installations of the same shop. Each has its own orders and configuration. The cloud dashboard also displays reports from the local cluster, but that reporting connection does not combine their databases or traffic.')

h('3. How the public AWS website works')
figure('aws','Figure 1. The public website uses Lambda and RDS. S3 holds deployment files.')
p('The customer’s browser requests the website through an AWS Lambda Function URL. A Function URL is an HTTPS address that can call the application directly. There is no API Gateway in the current request path.')
p('Lambda returns the built React website files. React then asks the API for product data and sends checkout requests. The Node.js backend talks to PostgreSQL running in Amazon RDS, which is AWS’s managed database service.')
p('Lambda is serverless: AWS manages the machines that run the function. You still have application code, limits and usage charges to manage. PostgreSQL remains a separately running RDS database; it is not inside Lambda.')
p('The database is private. The AWS application uses IAM database authentication and a verified TLS connection. IAM is AWS’s permission system; TLS protects the database connection. Deployment packages are stored in a private S3 bucket and loaded into Lambda during an update.')
p('The public website has not been deployed onto multiple AWS worker nodes. CloudFront, a content delivery network, is also not active in the current deployment. The local node map must not be described as AWS Kubernetes hosting.')

h('4. How products and checkout work')
figure('order','Figure 2. The backend checks the order, saves it and sends a receipt back.')
p('The frontend is the part the shopper sees. It is written in React and TypeScript and built using Vite. The backend is the Node.js code that checks requests and reads or writes PostgreSQL.')
step('The browser requests products. PostgreSQL returns the catalog and the website displays the items.')
step('The shopper chooses products, variants and quantities, then enters their contact and delivery details.')
step('The API checks the details. It rejects invalid quantities, unknown products, duplicate cart lines and incomplete contact fields.')
step('The server reads the current catalog prices and calculates the total. A price sent from the browser is not trusted.')
step('The API saves the order and returns a receipt. No money is collected.')
p('Each checkout has an idempotency key, which is a unique retry label. If the browser repeats the same checkout request, the API returns the existing order instead of creating a second one. If the key is reused for different order details, the API rejects that conflicting retry.')
table(['Route','Simple purpose','Who uses it'],[
('GET /api/products','Read the product catalog.','Website; local health demo probe.'),
('POST /api/orders','Validate and save a demo order.','Website checkout.'),
('GET /api/health','Check the API and its database connection.','Health probes and Kubernetes readiness.'),
('GET /api/monitoring','Return monitoring data after password validation.','Dashboard.'),
('POST /api/demo','Start or reset a local demonstration fault.','Authenticated local demo dashboard only.')],[1.8,2.8,1.9])
p('The separate AWS monitoring service also receives POST /api/cluster-report from the local reporter. It uses a different reporting token. There is no public API for listing orders or looking up arbitrary saved orders.')

h('5. What the client receives with Docker')
figure('delivery','Figure 3. The client receives software and setup files, then creates their own installation.')
p('An image is a packaged application recipe with its required runtime and files. A container is a running instance of that image. A volume is storage kept separately so data can survive replacement of a container.')
p('The website, API and monitoring UI are packaged together in the application image. PostgreSQL uses a separate database image. They are delivered together; the database is not embedded inside the website image.')
p('Docker Compose is the file that starts these pieces in the correct order. First the database becomes healthy. A one-time initializer then creates missing tables and seeds the eight products. Finally the application starts. Existing orders are preserved by the initializer.')
table(['Inside the delivery ZIP','Why it is included'],[
('Application and PostgreSQL image archive','Run the software without compiling it on the client’s laptop.'),
('Compose configuration','Connect the app and database and mount persistent storage.'),
('Windows and Linux/macOS startup scripts','Load images, create independent secrets and start the installation.'),
('Source archive and README','Allow review, customization and rebuilding.'),
('Release manifest, checksums and test records','Identify the packaged images and provide verification evidence.')],[2.45,4.05])
p('The existing release is deliverables/resilio-client-1.0.0.zip. Its images target Linux AMD64. Docker Desktop must use Linux containers. A compatible Docker host is enough for normal startup; Node.js and PostgreSQL do not need separate native installations on the client laptop.')
p('The ZIP excludes your live database, AWS credentials and existing deployment passwords. Every recipient creates their own secrets. The existing ZIP is the earlier standalone Compose release. The newer Kubernetes node map and fault-control deployment are separate; do not promise that ZIP automatically installs a multi-node cluster or includes every latest demo feature.')

h('6. How the local multi-node setup works')
figure('local-nodes','Figure 4. Two website copies run on separate worker nodes inside the same laptop.')
p('Kubernetes manages running application copies. A cluster is the whole group. A node is a member of that group. A pod is the unit Kubernetes runs for an application; here, each website pod contains an application container. A replica is another copy of that application.')
p('The local cluster is named resilio. kind creates its nodes as Docker containers. The control-plane node coordinates the cluster. resilio-worker and resilio-worker2 each run one website copy. PostgreSQL has one copy on resilio-worker, backed by a local persistent volume.')
p('A Kubernetes Service gives the browser one stable way to reach the website. It routes requests to ready website copies. The Service is reached through localhost:3003. Scheduling rules spread the two application replicas across the worker nodes.')
p('A readiness check asks whether a copy should receive traffic. A liveness check asks whether it is alive enough to keep running. During the copy-hang demonstration, readiness fails while the process remains alive. Kubernetes removes that copy from the Service’s ready destinations; it does not need to restart the node.')
p('There are three Kubernetes nodes and two website replicas. These are different counts. All nodes share the same laptop and Docker engine. They provide a useful multi-node demonstration, but not protection against the laptop itself failing.')

h('7. What the monitoring dashboard shows')
p('The dashboard replaces repeated trips to the AWS console for routine viewing. Its page requires a dashboard password. The browser requests readings from a monitoring API rather than receiving AWS credentials.')
table(['Dashboard area','How to read it'],[
('Service health','Whether the website, API and database checks succeed.'),
('Traffic and response charts','How much activity was observed and how long requests took.'),
('Resource readings','AWS RDS readings on the cloud dashboard; app-process and PostgreSQL readings locally.'),
('Deployment map','Control plane, workers, website placement and database placement.'),
('Ready-copy summary','How many website copies are ready and how many nodes host those ready copies.'),
('Node and pod details','Readiness, node pressure, pod phase, placement and restart counts.'),
('Alerts and activity','Active conditions and available alarm changes or current unready-copy messages.')],[1.7,4.8])
p('In the graph, green indicates healthy status. Amber indicates attention is needed or a report is out of date. A worker can still be a healthy node while its website copy is unready. The graph then says “App needs attention” rather than claiming the physical node has failed.')
p('AWS resource CPU and memory figures describe the RDS database. Local CPU and memory figures describe the application process. Node allocatable CPU and memory describe capacity available to Kubernetes, not measured live usage. Because the nodes share one host, their capacity figures should not be added together as independent laptop resources.')

h('8. How monitoring information reaches you')
figure('monitoring','Figure 5. The cloud dashboard combines AWS readings with a separately labelled local cluster report.')
sub('The AWS monitoring path')
p('A separate Python monitoring Lambda reads CloudWatch metrics, alarms and alarm history. CloudWatch is AWS’s service for collecting measurements, logs and alarm conditions. The monitoring Lambda also checks the public website and the API/database health endpoint. It returns a dashboard-friendly response after checking the dashboard password.')
p('The configured AWS alarms cover failed website health probes, application failures, handled API server errors, high database CPU, low database free memory and low database free storage. Alarm states are visible in the dashboard. Email and SMS notifications have not been configured.')
sub('The local monitoring path')
p('The application reads Kubernetes node and pod status using a service account with read access. It cannot read Kubernetes secrets or modify workloads. Local monitoring also measures the app process and queries PostgreSQL for connection count and database size.')
p('During local demo mode, monitoring sends a real request to the product API through the Kubernetes Service. A failed response or a response that takes more than two seconds makes the website probe fail. It also checks actual pod readiness for the copy-hang demonstration.')
sub('How local nodes appear in the cloud dashboard')
p('A scheduled reporter job runs about once a minute on the control-plane node. It sends a small, authenticated health report to the AWS monitoring endpoint. AWS stores the validated report privately in S3. The cloud dashboard reads that snapshot alongside its AWS metrics. The Kubernetes API is not exposed publicly.')
table(['Update or check','Configured timing'],[
('Local demo dashboard refresh','Every 5 seconds while visible, with auto-refresh enabled.'),
('Cloud dashboard browser refresh','Every 30 seconds while visible, with auto-refresh enabled.'),
('CloudWatch metric time buckets','Five minutes; readings can arrive later.'),
('Scheduled AWS website health probe','Every five minutes.'),
('Local cluster report to AWS','About once a minute.'),
('Local report marked stale','After more than three minutes without a fresh report.'),
('Website-copy readiness check','Every five seconds; detection/recovery can take around 15 seconds.')],[2.55,3.95])
p('Refresh frequency is not the same as measurement frequency. A cloud page refreshing every 30 seconds does not create a new five-minute CloudWatch measurement. If the laptop or Docker is off, local reports stop and the cloud dashboard should show stale data, not fresh health.')

h('9. How the error demonstrations work')
figure('fault-recovery','Figure 6. Fault injection produces real failures; checks detect them and recovery clears them.')
p('The local dashboard contains Health detection demo under Nodes. These buttons change actual local API behavior. They do not simply paint the dashboard red. The controls are disabled on AWS Lambda and in the standalone Compose installation unless the required local Kubernetes demo conditions are present.')
table(['Demo button','What really changes','What you should observe'],[
('Cause website API errors','Product and order API requests return HTTP 503, meaning temporarily unavailable.','Refresh the storefront to see a product-loading error. The product probe fails and an alert appears.'),
('Slow website by 8 seconds','Product and order API requests wait eight seconds before normal processing.','Requests feel slow. The two-second product probe times out and reports the problem.'),
('Hang website copy on this node','The selected worker’s website copy fails readiness and delays product/order requests.','The copy becomes unready, its graph box turns amber, and the ready-copy count changes from two to one.'),
('Restore now','Clears the shared demonstration state.','Requests return to normal; readiness recovers and the graph returns to two ready copies.')],[1.55,2.45,2.5])
p('For the copy-hang scenario, the node and database stay running. The other ready copy can continue serving traffic after readiness detection. The all-copy API-error scenario is different: both copies return errors, so routing cannot fix that outage while the fault is active.')
p('Demo state is stored in a small shared PostgreSQL table. This lets both website replicas see the same selected fault and expiry time. Each fault lasts at most two minutes of active injection. Expiry is checked on the server, so closing the browser does not prevent recovery. In-flight delayed requests may still take time to finish, and readiness takes additional time to update.')
p('The endpoint requires the local dashboard password, JSON input and a supported scenario. A node target must be a ready worker. The controls do not grant permission to pause Docker, delete nodes or modify Kubernetes workloads. They do not delete orders or database records.')

h('10. A simple showcase walkthrough')
step('Keep Docker running. Open the local dashboard at localhost:3003/monitor and sign in with the local dashboard password. Keep auto-refresh on and the tab visible.')
step('Click Nodes. Start by showing three ready cluster nodes and two ready website copies across two worker nodes. Explain that PostgreSQL has one copy.')
step('Open the local storefront in another tab. Start the website API-error demo, then refresh that storefront. Return to the dashboard to show the failed product probe and alert.')
step('Press Restore now. Wait for healthy checks to return before starting the next scenario. A historical error count may remain because it includes earlier requests.')
step('Select a worker and start Hang website copy on this node. Allow about 15 seconds for readiness detection. Show the amber graph box, one ready website copy and the unready pod details.')
step('Open the local product API to show the surviving copy responding after detection. Explain that the website can continue because another copy is ready.')
step('Press Restore now, or leave the browser open to show automatic recovery after two minutes. Wait for both copies to become ready again.')
p('Use the local dashboard for the fastest demonstration. The AWS page receives local snapshots about once a minute and may miss a very short fault if you restore it before the next report. The public AWS storefront is a separate installation and will not show these local injected failures.')

h('11. Where to open the project')
link('Local multi-node dashboard', 'http://localhost:3003/monitor')
link('Local multi-node storefront', 'http://localhost:3003')
link('Standalone Docker Compose dashboard', 'http://localhost:3000/monitor')
link('Public AWS website', 'https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws/')
link('Public AWS monitoring dashboard', 'https://qhxgmluy4ilebprnyhf4hs2tnu0tzwxv.lambda-url.ap-south-1.on.aws/monitor')
p('“localhost” means the machine where the browser is running. These local links work on the laptop running Docker. On a phone, localhost means the phone, so it cannot automatically reach the laptop’s containers. The public AWS links are reachable from other devices when the cloud services are available.')
p('Local dashboard password location: .secrets/dashboard. AWS dashboard password location: .deploy/dashboard-access.txt. These are separate credentials. A client installation creates its own .secrets folder. Share the guide and software package without copying your existing secret files.')

h('12. Data storage and access protection')
p('PostgreSQL stores catalog data and demo orders, including the checkout details required for the receipt. Demo orders can therefore contain personal details if real details are entered. Use fictional details for showcases.')
p('The local database is not published on a host database port. The app connects through an internal Docker or Kubernetes network. The application container runs without root privileges. Its root filesystem is read-only, and credentials are provided separately from the image.')
p('Docker Compose stores database data in a named volume. Restarting or replacing the app container does not erase the database. Removing a volume can erase its data. The local kind database storage is tied to the cluster; deleting that cluster removes its local storage. A persistent volume is useful storage, not an independent backup.')
p('The AWS database has encrypted storage, private networking, deletion protection and configured one-day automated backups. It is single-AZ, meaning it has no configured standby in another availability zone. Application and probe logs are configured for 14-day retention. Request logging records metadata rather than checkout bodies.')
p('The client README includes database backup and restore instructions. Backups should be stored privately and restored into a separately prepared target. Keeping an image archive alone does not back up orders.')

h('13. What has been tested')
p('The saved records support the following completed checks. They describe tests already performed, rather than continuous guarantees about every future run.')
table(['Area','Recorded verification'],[
('Backend tests','Ten tests passed after the demo feature was added. Coverage includes validation, trusted pricing, monitoring authentication, static-file boundaries, expiry and environment restrictions.'),
('Website and checkout','Catalog, images, database health, persisted demo checkout, duplicate retry, conflicting retry and invalid input checks passed.'),
('Docker client delivery','The earlier delivery archive was loaded into an isolated fresh installation. Checkout and dashboard access were checked; outage reporting and order persistence were also tested.'),
('Multi-node placement','Three actual nodes were reported and two application replicas were spread across the workers. A separate worker-stop test showed Not Ready and recovery.'),
('Demo errors and slowness','Real HTTP 503 responses and eight-second response delays were detected while the monitoring endpoint remained accessible.'),
('Copy hang and recovery','The selected copy failed Kubernetes readiness; the other served products. Server-side expiry restored both copies without a browser timer.'),
('Access and rendering','Unauthorized requests and invalid targets were rejected. The graph’s amber warning and Restore now were also checked through the dashboard.')],[1.55,4.95])
p('The earlier full worker-stop test observed a transient timeout during detection. Do not describe this setup as zero downtime. The latest fault test record reports the website, API and database healthy at the end of the test.')

h('14. Current limits and the next stage')
bullet('All local nodes share one laptop. Laptop, Docker or host-network failure can stop the entire local setup.')
bullet('Local PostgreSQL has one copy on one worker. There is no database replication or automatic database failover.')
bullet('AWS uses Lambda plus single-AZ RDS. There is no deployed AWS multi-node Kubernetes cluster.')
bullet('The cloud dashboard combines AWS readings with local snapshots; its top service-health cards describe AWS, while its node map describes the laptop cluster.')
bullet('The local request charts are per application process and reset when that process restarts. They are not a centralized, durable traffic history for every replica.')
bullet('The AWS database previously showed low freeable memory and an active memory alarm. That recorded condition needs a fresh capacity review before increasing load.')
bullet('No real payments, customer sign-in system, email/SMS alert delivery, or billing dashboard have been implemented.')
bullet('Billing is the next planned stage. This guide makes no current price claim or spending-cap promise; cloud resources can continue to incur charges while running.')
p('For a future client production deployment, the next design decisions include independent cloud hosts, database availability and backups, HTTPS/network access for the client installation, and the exact monitoring and billing requirements. Those are follow-on work, not capabilities already supplied by the existing ZIP.')

h('15. Project files behind this guide')
p('The explanations and diagrams were checked against these local implementation files and verification records. They are included here so a developer can find the relevant code without needing to read every file.')
table(['Files','What they establish'],[
('README.md; CLIENT-README.md; compose.yaml; Dockerfile','Deployment boundaries, packaging, runtime and client startup.'),
('server/index.mjs; server/order.mjs; src/api.ts','API routes, product loading, checkout validation, pricing and retry handling.'),
('infra/aws-stack.json; infra/monitor-stack.json; infra/monitor-api.py','AWS infrastructure, metrics, alarms, authenticated collection and snapshots.'),
('k8s/app.json; k8s/database.json; k8s/access.yaml; k8s/README.md','Replicas, placement, database storage, readiness and service-account permissions.'),
('server/cluster.mjs; server/cluster-report.mjs; server/monitor.mjs','Node/pod summaries, local measurements and reporting.'),
('server/demo.mjs; src/monitoring/DemoControls.tsx; ClusterTopology.tsx','Fault behavior, dashboard controls, expiry and graph state.'),
('scripts/verify-demo.mjs; .deploy/demo-validation.json','Real error, slowness, readiness, surviving-copy and automatic-recovery checks.'),
('.deploy/kubernetes-validation.json; delivery verification records','Earlier placement, worker-outage, package-installation and persistence evidence.')],[3.0,3.5])
for row in doc.tables[-1].rows:
    for cell in row.cells:
        for para in cell.paragraphs:
            para.paragraph_format.space_before=Pt(2)
            para.paragraph_format.space_after=Pt(2)
            for run in para.runs: run.font.size=Pt(10.5)
end=doc.add_paragraph();end.paragraph_format.space_before=Pt(0);end.paragraph_format.space_after=Pt(0);end.paragraph_format.line_spacing=Pt(1);end.add_run().font.size=Pt(1)
doc.core_properties.title='Resilio: how the project works';doc.core_properties.subject='Implemented system, flowcharts and beginner demonstration guide';doc.core_properties.author='Resilio';doc.core_properties.keywords='Resilio, monitoring, Docker, Kubernetes, AWS, fault demonstration'
target=OUT/'Resilio_Project_Guide.docx';doc.save(target)
print(json.dumps({'document':str(target),'figures':len(diagrams),'paragraphs':len(doc.paragraphs),'tables':len(doc.tables)},indent=2))
