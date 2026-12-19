import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.request import Request,urlopen
from urllib.error import HTTPError
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from app.navigation import validate_navigation

class NavigationTests(unittest.TestCase):
    def test_graph_back_preserves_fixed_and_disabled_routes(self):
        raw = {'enabled': True, 'mode': 'graph', 'schemaVersion': 2, 'slides': {
            'a': {'back': None}, 'b': {}, 'c': {'back': 'a'},
        }}
        rules = validate_navigation(raw, ['a', 'b', 'c'])['slides']
        self.assertIsNone(rules['a']['back'])
        self.assertNotIn('back', rules['b'])
        self.assertEqual(rules['c']['back'], 'a')
        for target in ('c', 'missing', True):
            raw['slides']['c']['back'] = target
            with self.assertRaises(ValueError):
                validate_navigation(raw, ['a', 'b', 'c'])

    def test_canvas_mode_roundtrip(self):
        raw={'enabled':True,'mode':'graph','schemaVersion':2,'slides':{},'canvas':{'positions':{'root':{'x':80,'y':240}}}}
        for mode in ('auto','manual'):
            raw['canvas']['mode']=mode
            self.assertEqual(validate_navigation(raw,['root'])['canvas']['mode'],mode)
        for mode in ('unknown',None,True,[]):
            raw['canvas']['mode']=mode
            with self.assertRaises(ValueError):validate_navigation(raw,['root'])
        del raw['canvas']['mode']
        self.assertNotIn('mode',validate_navigation(raw,['root'])['canvas'])

    def test_many_outgoing_links_and_single_default(self):
        order=['root']+[f's{i}' for i in range(10)]
        links=[{'id':f'l{i}','target':f's{i}'} for i in range(10)]
        route={'links':links,'defaultLink':'l5','hotspots':[{'id':'z','linkId':'l3','target':'stale','x':.1,'y':.2,'w':.2,'h':.2}]}
        raw={'enabled':True,'mode':'graph','schemaVersion':2,'slides':{'root':route}}
        nav=validate_navigation(raw,order)
        self.assertEqual(len(nav['slides']['root']['links']),10)
        self.assertEqual(nav['slides']['root']['next'],'s5')
        self.assertEqual(nav['slides']['root']['hotspots'][0]['target'],'s3')
        self.assertNotIn('back',nav['slides']['root'])
        import copy
        for mutate in [lambda r:r.update(defaultLink=None),lambda r:r['links'].append(r['links'][0]),lambda r:r['hotspots'][0].update(linkId='l5'),lambda r:r['hotspots'][0].update(linkId='missing'),lambda r:r['links'][0].update(target='root')]:
            case=copy.deepcopy(raw);mutate(case['slides']['root'])
            with self.assertRaises(ValueError):validate_navigation(case,order)
        raw['slides']['root']={'links':[links[0]],'hotspots':[]}
        self.assertEqual(validate_navigation(raw,order)['slides']['root']['defaultLink'],'l0')

    def scenario(self):return {'enabled':True,'main':['a','c'],'slides':{'a':{'hotspots':[{'id':'more','label':'Details','target':'b','x':.2,'y':.3,'w':.4,'h':.2}]},'b':{'next':'c','back':'a'}}}
    def test_validation_and_defaults(self):
        nav=validate_navigation(self.scenario(),['a','b','c']);self.assertFalse(nav['slides']['a']['hotspots'][0]['visible']);self.assertEqual(nav['slides']['b']['back'],'a');self.assertEqual(validate_navigation(None,['a']),{'enabled':False})
        disabled=validate_navigation({**self.scenario(),'enabled':False},['a','b','c']);self.assertFalse(disabled['enabled']);self.assertEqual(disabled['slides']['b']['back'],'a')
    def test_invalid_route_references_and_rectangles(self):
        cases=[]
        for key,value in [('main',['a','a']),('main',[]),('main',['missing'])]:
            n=self.scenario();n[key]=value;cases.append(n)
        for key,value in [('target','missing'),('target','a'),('x',float('nan')),('w',-.1),('w',1),('y',True)]:
            n=self.scenario();n['slides']['a']['hotspots'][0][key]=value;cases.append(n)
        n=self.scenario();n['slides']['b']['back']='missing';cases.append(n)
        for n in cases:
            with self.subTest(n=n),self.assertRaises(ValueError):validate_navigation(n,['a','b','c'])
        with self.assertRaises(ValueError):validate_navigation(self.scenario(),['a','c'])
    def test_nested_branches_are_preserved_and_validated(self):
        order=['root','p1','n1','deep','n2','p2','end']
        raw={'enabled':True,'main':['root','end'],'slides':{},'branches':[
            {'id':'parent','name':'Parent','parent':None,'slides':['p1','p2']},
            {'id':'nested','name':'Nested','parent':'parent','slides':['n1','n2']},
            {'id':'deep','name':'Deep','parent':'nested','slides':['deep'],'returnTo':'n2'}]}
        self.assertEqual(validate_navigation(raw,order)['branches'],raw['branches'])
        disabled=validate_navigation({**raw,'enabled':False},order);self.assertEqual(disabled['branches'],raw['branches'])
        for mutate in [lambda b:b[0].update(parent='deep'),lambda b:b[1].update(parent='missing'),lambda b:b[2].update(slides=['n1']),lambda b:b[2].update(slides=['root']),lambda b:b[2].update(returnTo='deep'),lambda b:b[2].update(slides=[]),lambda b:b[2].update(slides=['missing'])]:
            import copy
            case=copy.deepcopy(raw);mutate(case['branches'])
            with self.assertRaises(ValueError):validate_navigation(case,order)

    def test_branch_anchor_stays_in_its_parent_path(self):
        raw={'enabled':True,'main':['root','after'],'slides':{},'branches':[
            {'id':'p','name':'Parent','parent':None,'entryFrom':'root','slides':['extra','last']},
            {'id':'c','name':'Child','parent':'p','entryFrom':'extra','slides':['child']}]}
        order=['root','extra','child','last','after']
        self.assertEqual(validate_navigation(raw,order)['branches'],raw['branches'])
        for invalid in ['child','after','missing',True]:
            import copy
            case=copy.deepcopy(raw);case['branches'][1]['entryFrom']=invalid
            with self.assertRaises(ValueError):validate_navigation(case,order)

    def test_free_graph_canvas_validation_and_fixed_start(self):
        raw={'enabled':True,'mode':'graph','main':['end','root'],'slides':{'root':{'next':'end','back':None,'backAutomatic':True}},'branches':[],'canvas':{'positions':{'root':{'x':999,'y':999},'end':{'x':-123.4567,'y':500.1234}}}}
        clean=validate_navigation(raw,['root','end']);self.assertEqual(clean['main'],['root','end']);self.assertEqual(clean['canvas']['positions']['root'],{'x':80,'y':240});self.assertEqual(clean['canvas']['positions']['end']['x'],-123.457);self.assertEqual(clean['mode'],'graph')
        import copy
        for value in [float('nan'),float('inf'),True,'100',1000001]:
            case=copy.deepcopy(raw);case['canvas']['positions']['end']['x']=value
            with self.assertRaises(ValueError):validate_navigation(case,['root','end'])
        case=copy.deepcopy(raw);case['canvas']['positions']['missing']={'x':0,'y':0}
        with self.assertRaises(ValueError):validate_navigation(case,['root','end'])
        case=copy.deepcopy(raw);case['branches']=[{'id':'old','slides':['end']}]
        with self.assertRaises(ValueError):validate_navigation(case,['root','end'])

if __name__=='__main__':unittest.main()
