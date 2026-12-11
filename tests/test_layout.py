import sys
from pathlib import Path
import unittest
import xml.etree.ElementTree as E
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from app.scene import Painter
from app.converter import NS
from app.charts import chart

class LayoutTests(unittest.TestCase):
    def painter(self):
        p=Painter(None,None,{'id':'generic'},{});p.color_map={};return p
    def test_small_runs_control_paragraph_strut_and_percentage_spacing(self):
        shape=E.fromstring(f'''<p:sp xmlns:p="{NS['p']}" xmlns:a="{NS['a']}"><p:txBody><a:bodyPr anchor="ctr"/><a:p><a:pPr><a:defRPr/><a:lnSpc><a:spcPct val="90000"/></a:lnSpc></a:pPr><a:r><a:rPr sz="1200"/><a:t>Small text</a:t></a:r></a:p></p:txBody></p:sp>''')
        parent=E.Element('div');self.painter().text(shape,[],parent,None)
        style=parent.find('.//p').get('style')
        self.assertIn('font-size:16.0px',style)
        self.assertIn('line-height:1.08',style)
    def test_chart_edge_title_hidden_ticks_and_multiline_labels(self):
        c='http://schemas.openxmlformats.org/drawingml/2006/chart'
        doc=E.fromstring(f'''<c:chartSpace xmlns:c="{c}" xmlns:a="{NS['a']}"><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:rPr sz="1200"/><a:t>Title</a:t></a:r></a:p></c:rich></c:tx><c:layout><c:manualLayout><c:xMode val="edge"/><c:x val="0.3"/><c:y val="0.02"/></c:manualLayout></c:layout></c:title><c:plotArea><c:barChart><c:ser><c:val><c:numLit><c:pt idx="0"><c:v>6</c:v></c:pt></c:numLit></c:val><c:dLbls><c:dLbl><c:idx val="0"/><c:tx><c:rich><a:p><a:r><a:rPr sz="1000"/><a:t>First</a:t></a:r></a:p><a:p><a:r><a:rPr sz="1000"/><a:t>Second</a:t></a:r></a:p></c:rich></c:tx></c:dLbl></c:dLbls></c:ser></c:barChart><c:valAx><c:delete val="1"/></c:valAx></c:plotArea></c:chart></c:chartSpace>''')
        root=E.Element('div');chart(self.painter(),root,doc,600,300)
        svg=root[0];title=svg.find(".//g[@data-chart-text='title']/text")
        self.assertGreater(float(title.get('x')),180)
        self.assertFalse(any(n.get('text-anchor')=='end' for n in svg.findall('text')))
        labels=svg.findall(".//g[@data-chart-text='data-label']/text")
        self.assertEqual(len(labels),2)
        self.assertLess(float(labels[1].get('y')),float(svg.find('rect').get('y')))

if __name__=='__main__':unittest.main()
