const assert=require('node:assert/strict'),vm=require('node:vm');
const {createApp}=require('./app-harness.cjs');

(async()=>{
 const h=createApp();
 const run=expr=>vm.runInContext(expr,h.ctx);

 // 1. Mode guide exposes FAQ button & opening FAQ sets wide faq-dialog class
 await h.api.action('mode-guide');
 assert(h.$('#dialogBody').innerHTML.includes('data-action="faq"'),'Mode guide links directly to illustrated FAQ');
 await h.api.action('faq');
 assert(h.$('#dialog').open,'FAQ opens in dialog');
 assert(h.$('#dialog').classList.contains('faq-dialog'),'FAQ applies faq-dialog wide layout class');

 // 2. All 10 illustrated FAQ cards render bespoke inline SVG diagrams
 const allItems=run('FAQ_ITEMS');
 assert.equal(allItems.length,10,'FAQ contains 10 realistic illustrated entries');
 const listHTML=h.$('#faqList').innerHTML;
 for(const item of allItems){
  assert(listHTML.includes(`data-faq-id="${item.id}"`),`FAQ renders card ${item.id}`);
 }
 const svgCount=(listHTML.match(/<svg class="faq-diagram"/g)||[]).length;
 assert.equal(svgCount,10,'Every FAQ card renders an illustrated vector diagram');

 // 3. Category filtering works cleanly
 await h.api.action('faq:props');
 const propsHTML=h.$('#faqList').innerHTML;
 assert(propsHTML.includes('data-faq-id="set-props"'));
 assert(propsHTML.includes('data-faq-id="hand-props"'));
 assert(!propsHTML.includes('data-faq-id="lan-sync"'),'Category filter hides non-matching items');

 // 4. Live keyword search (Chinese & English) + empty state reset
 h.$('#faqSearch').value='trackpad';
 h.$('#faqSearch').oninput();
 assert(h.$('#faqList').innerHTML.includes('data-faq-id="timeline-zoom-rows"'),'English keyword matches timeline pinch FAQ');
 assert(!h.$('#faqList').innerHTML.includes('data-faq-id="set-props"'));

 h.$('#faqSearch').value='大道具';
 h.$('#faqSearch').oninput();
 assert(h.$('#faqList').innerHTML.includes('data-faq-id="set-props"'),'Chinese keyword matches set-props FAQ');

 h.$('#faqSearch').value='zzzz_nomatch_12345';
 h.$('#faqSearch').oninput();
 assert(h.$('#faqList').innerHTML.includes('faqResetFilter'),'Unmatched query shows reset empty state');
 h.$('#faqResetFilter').onclick();
 assert.equal((h.$('#faqList').innerHTML.match(/<svg class="faq-diagram"/g)||[]).length,10,'Reset restores all 10 FAQ cards');

 // 5. Closing modal or opening another modal clears faq-dialog class
 run('closeModal()');
 assert(!h.$('#dialog').classList.contains('faq-dialog'),'closeModal cleans up faq-dialog class');

 // 6. Feature finder discovers both FAQ and Props
 const faqHits=run('featureMatches("FAQ")');
 assert(faqHits.some(c=>c.id==='faq'),'Feature finder discovers FAQ');
 const propHits=run('featureMatches("大道具")');
 assert(propHits.some(c=>c.id==='props'),'Feature finder discovers Props');

 // 7. Zero missing translations across all 4 target languages (including SVG diagram labels!)
 for(const lang of ['en','zh-TW','es','ja']){
  h.api.setInterfaceLanguage(lang);
  await h.api.action('faq');
  assert.deepEqual([...h.ctx.StageI18n.missing],[],`Zero missing FAQ translations in ${lang}`);
  run('closeModal()');
 }

 console.log('PASS: Illustrated FAQ handbook (10 SVG-illustrated guides, categories, CN/EN search, empty reset, modal cleanup, feature finder, and 4-language i18n)');
})();
