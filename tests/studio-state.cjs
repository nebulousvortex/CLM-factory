/* Exercise editor state and ordered writes independently of React and the converter. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

(async () => {
  global.window = global;
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '../app/player/navigation.js'), 'utf8'));
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '../web/map-layout.js'), 'utf8'));
  const {loadDraft, payload, editNavigation, connectionAction} = await import(pathToFileURL(path.join(__dirname, '../web/studio/model.ts')));
  const {SaveQueue} = await import(pathToFileURL(path.join(__dirname, '../web/studio/api.ts')));
  const {slideCount, fileSize} = await import(pathToFileURL(path.join(__dirname, '../web/studio/format.ts')));
  assert.deepEqual([1, 2, 5, 11, 14, 21, 22, 111].map(slideCount), ['1 слайд','2 слайда','5 слайдов','11 слайдов','14 слайдов','21 слайд','22 слайда','111 слайдов']);
  assert.equal(fileSize(2048), '2 КБ');
  assert.equal(fileSize(1572864), '1,5 МБ');
  const project = {id: 'p', name: 'Test', revision: 3, slides: [1, 2, 3].map(n => ({id: 's' + n, number: n, title: 'Slide ' + n}))};
  let draft = loadDraft(project);
  draft.slides = [draft.slides[0], draft.slides[2], draft.slides[1]];
  draft.settings.order = ['s1', 's3'];
  assert.deepEqual(payload(draft).order, ['s1', 's3']);
  assert.deepEqual(payload(draft).navigation, {enabled: false});
  draft = editNavigation(draft, {}, nav => connectionAction(nav, {source: 's3'}, 'assign', 's1'));
  assert.equal(draft.settings.navigation.slides.s1.next, 's3', 'first graph action uses current included order');
  assert.equal(draft.settings.navigation.slides.s3.next, 's1');
  draft.settings.order.push('s2');
  draft = editNavigation(draft, {}, nav => connectionAction(nav, {source: 's1'}, 'assign', 's2'));
  let nav = draft.settings.navigation, extra = nav.slides.s1.links.find(l => l.target === 's2');
  draft = editNavigation(draft, {}, nav => nav.slides.s1.hotspots.push({id: 'z', linkId: extra.id, target: 's2', x: .1, y: .1, w: .2, h: .2}));
  draft = editNavigation(draft, {}, nav => connectionAction(nav, {source: 's1', linkId: extra.id}, 'assign', 's3'));
  assert.equal(draft.settings.navigation.slides.s1.hotspots[0].target, 's3');
  draft = editNavigation(draft, {}, nav => connectionAction(nav, {source: 's1', linkId: extra.id}, 'default'));
  assert.deepEqual(draft.settings.navigation.slides.s1.hotspots, [], 'default transitions never retain clickable areas');
  draft = editNavigation(draft, {}, nav => connectionAction(nav, {source: 's1', linkId: extra.id}, 'delete'));
  assert.equal(draft.settings.navigation.slides.s1.links.length, 1);
  assert.equal(draft.settings.navigation.slides.s1.defaultLink, draft.settings.navigation.slides.s1.links[0].id);
  const legacy = loadDraft({...project, settings: {navigation: {
    enabled: true, main: ['s1', 's2', 's3'], slides: {s2: {back: null}, s3: {back: 's1'}},
  }}});
  const migrated = payload(editNavigation(legacy, {}, nav => {
    nav.slides.s1.links[0].label = 'Changed';
  })).navigation;
  assert.equal(migrated.slides.s2.back, null);
  assert.equal(migrated.slides.s3.back, 's1');
  const layers = [{id: 'media', slideId: 's1', assetId: 'a'.repeat(64), x: 0, y: 0, w: .5, h: .5, fit: 'contain', label: ''}];
  const mediaSlides = [{id: 'media-intro', assetId: layers[0].assetId, title: 'Intro', fit: 'contain'}];
  const withMedia = loadDraft({...project, slides: [...project.slides, {...mediaSlides[0], number: 4}], settings: {layers, mediaSlides}});
  const editedMedia = editNavigation(withMedia, {}, value => connectionAction(value, {source: 's1'}, 'assign', 's3'));
  assert.deepEqual(payload(editedMedia).layers, layers, 'editing navigation preserves media from the MCP plan');
  assert.deepEqual(payload(editedMedia).mediaSlides, mediaSlides, 'editing navigation preserves standalone media slides');

  const writes = [], gates = [], states = [], queue = new SaveQueue();
  queue.initialize('p', 3);
  global.fetch = (url, options) => new Promise(resolve => {
    writes.push({url, revision: options.headers['If-Match'], value: JSON.parse(options.body)});
    gates.push(value => resolve({ok: true, json: async () => ({revision: value})}));
  });
  const settings = payload(draft);
  const a = queue.save('p', settings, state => states.push(state));
  settings.title = 'Second';
  const b = queue.save('p', settings, state => states.push(state));
  settings.title = 'Never sent';
  await new Promise(setImmediate);
  assert.equal(writes.length, 1, 'second save waits for the first');
  assert.equal(writes[0].value.title, 'Test', 'the captured snapshot is immutable');
  gates.shift()(4); await a; await new Promise(setImmediate);
  assert.equal(writes[1].revision, '4', 'revision is read when a queued request starts');
  assert.equal(writes[1].value.title, 'Second');
  gates.shift()(5); await b;
  assert.equal(states.filter(s => s === 'Настройки сохранены').length, 1, 'an earlier response cannot mark a newer action saved');
  const build = queue.startBuild('p', settings);
  const afterBuild = queue.save('p', settings, () => {});
  await new Promise(setImmediate);
  assert.equal(writes.length, 3, 'a later save waits for the build request');
  assert.equal(writes[2].revision, '5');
  gates.shift()(6);
  await build; await new Promise(setImmediate);
  assert.equal(writes[3].revision, '6');
  gates.shift()(7); await afterBuild;
  global.fetch = async () => ({ok: false, json: async () => ({error: 'Conflict'})});
  await assert.rejects(queue.save('p', settings, () => {}), /Conflict/);
  assert.equal(queue.revision('p'), 7, 'a conflict never advances the local revision');
  await assert.rejects(queue.wait('p'), /Conflict/);
  console.log('Studio state: current-order migration, linked areas, defaults, immutable saves, ordered revisions and conflicts passed');
})().catch(error => {console.error(error); process.exitCode = 1;});
