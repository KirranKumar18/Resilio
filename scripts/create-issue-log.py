"""Regenerate the user's simple three-part Word issue log from its JSON history."""
from pathlib import Path
import json
from datetime import datetime
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

root=Path(__file__).resolve().parents[1]
issues=json.loads((root/'docs/issue-log.json').read_text(encoding='utf-8'))
assert len({x['id'] for x in issues})==len(issues)
doc=Document();section=doc.sections[0]
section.page_width=Inches(8.5);section.page_height=Inches(11)
section.top_margin=section.bottom_margin=section.left_margin=section.right_margin=Inches(1)
for name in ['Normal','Title','Heading 1','Header','Footer']:
    st=doc.styles[name];st.font.name='Times New Roman';st.font.color.rgb=RGBColor(0,0,0)
    fonts=st.element.get_or_add_rPr().get_or_add_rFonts()
    for k in ['asciiTheme','hAnsiTheme','eastAsiaTheme','cstheme']:
        fonts.attrib.pop(qn('w:'+k),None)
    fonts.set(qn('w:ascii'),'Times New Roman');fonts.set(qn('w:hAnsi'),'Times New Roman')
normal=doc.styles['Normal'];normal.font.size=Pt(12);normal.paragraph_format.line_spacing=1.1;normal.paragraph_format.space_after=Pt(6)
for name,size in [('Title',19),('Heading 1',15)]:
    st=doc.styles[name];st.font.size=Pt(size);st.font.bold=True;st.paragraph_format.keep_with_next=True;st.paragraph_format.space_before=Pt(12);st.paragraph_format.space_after=Pt(6)
for border in doc.styles['Title'].element.xpath('./w:pPr/w:pBdr/w:bottom'):border.set(qn('w:val'),'nil')
section.header.paragraphs[0].text='Resilio development issue log'
footer=section.footer.paragraphs[0];footer.add_run('Updated '+datetime.now().strftime('%d %B %Y')+' | Page ')
field=OxmlElement('w:fldSimple');field.set(qn('w:instr'),'PAGE');footer._p.append(field)
doc.add_paragraph('Resilio issue log','Title')
doc.add_paragraph('A running record of real problems encountered while building and deploying the project. Each entry explains what we tried, why it failed, and the solution. Unconfirmed causes and unfinished fixes are stated clearly.')
for issue in issues:
    doc.add_heading(issue['id']+' — '+issue['title'],level=1)
    p=doc.add_paragraph(issue['date']);p.paragraph_format.keep_with_next=True
    for label,key in [('What we tried','tried'),('Why it failed','cause'),('Solution','solution')]:
        p=doc.add_paragraph();p.paragraph_format.keep_together=True;p.paragraph_format.keep_with_next=key!='solution';p.add_run(label+': ').bold=True;p.add_run(issue[key])
out=root/'output/documents/Resilio_Issue_Log.docx';out.parent.mkdir(parents=True,exist_ok=True)
doc.core_properties.title='Resilio issue log';doc.core_properties.author='Resilio'
doc.save(out);print(f'Created {out} with {len(issues)} issues.')
