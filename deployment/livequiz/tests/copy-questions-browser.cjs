const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
 try{
 const page=await browser.newPage({viewport:{width:390,height:844}}),base=process.env.LIVEQUIZ_BASE||'http://127.0.0.1:8797';
 page.setDefaultTimeout(10000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/_test_login.php');
 const seeded=await page.evaluate(async()=>{
  const boot=await(await fetch('index.php?api=bootstrap')).json();
  const save=async content=>(await(await fetch('index.php?api=save',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':boot.csrf},body:JSON.stringify({content})})).json());
  const questions=['First','Second','Third'].map((prompt,i)=>({type:i===2?'text':'single',prompt,code:'  print('+i+')\n\n',youtube:'dQw4w9WgXcQ',youtube_start:12,image:null,seconds:30+i,options:i===2?[]:['A','B'],correct:i===2?[]:[0],accepted:i===2?['three']:[]}));
  const source=await save({title:'Copy source',questions});
  const target=await save({title:'Copy target',private:true,questions:[questions[1]]});
  const full=await save({title:'Full target',questions:Array(50).fill(questions[1])});
  return {source:source.id,target:target.id,full:full.id};
 });
 const read=async id=>page.evaluate(async id=>(await(await fetch('index.php?api=quiz&id='+id)).json()),id);
 const original=await read(seeded.target),source=await read(seeded.source);
 await page.goto(base+'/?edit='+seeded.source);
 const cards=page.locator('.question-editor');await cards.nth(2).waitFor();
 await page.getByRole('button',{name:'Velg alle spørsmål',exact:true}).click();
 assert.equal(await cards.locator('input[type=checkbox]:checked').count(),3);
 await page.getByRole('button',{name:'Fjern alle valg',exact:true}).click();
 assert.equal(await cards.locator('input[type=checkbox]:checked').count(),0);
 assert.equal(await cards.getByRole('checkbox',{name:/Velg spørsmål/}).filter({visible:true}).count(),3);
 await cards.nth(2).getByLabel('Velg spørsmål 3',{exact:true}).check();
 await cards.nth(0).getByLabel('Velg spørsmål 1',{exact:true}).check();
 await cards.nth(0).getByRole('button',{name:'Utvid spørsmål 1',exact:true}).click();
 await cards.nth(0).getByLabel('Spørsmål',{exact:true}).fill('Edited first');
 await page.getByRole('button',{name:'Skjul alle spørsmål',exact:true}).click();
 assert.equal(await cards.nth(0).getByLabel('Velg spørsmål 1',{exact:true}).isChecked(),true);
 const open=async()=>{await page.getByRole('button',{name:'Kopier valgte spørsmål',exact:true}).click();await page.locator('dialog').waitFor();};
 await open();
 const dialog=page.locator('dialog'),destination=dialog.getByLabel('Kopier til quiz');
 assert.equal(await destination.locator('option[value="'+seeded.source+'"]',).count(),0);
 await destination.selectOption(seeded.full);await dialog.getByRole('button',{name:'Kopier spørsmål',exact:true}).click();
 await dialog.getByText(/Målquizen kan ha maks 50/).waitFor();
 assert.equal((await read(seeded.full)).content.questions.length,50);
 await destination.selectOption(seeded.target);
 // Lose a successful response, then retry the same payload without appending twice.
 let lost=false;
 await page.route('**/index.php?api=save',async route=>{
  if(!lost&&route.request().postDataJSON().id===seeded.target){lost=true;await route.fetch();await route.abort('failed');}else await route.continue();
 });
 await dialog.getByRole('button',{name:'Kopier spørsmål',exact:true}).click();
 await dialog.getByRole('button',{name:'Prøv igjen',exact:true}).click();
 await dialog.waitFor({state:'detached'});
 const copied=await read(seeded.target);source.content.questions[0].prompt='Edited first';
 assert.deepEqual(copied.content,{...original.content,questions:[...original.content.questions,source.content.questions[0],source.content.questions[2]]});
 assert.equal(copied.revision,original.revision+1);
 // Concurrent edits after target read must be retained, with a conflict shown.
 await page.unroute('**/index.php?api=save');await open();await destination.selectOption(seeded.target);
 let conflict=false;
 await page.route('**/index.php?api=save',async route=>{
  const body=route.request().postDataJSON();
  if(!conflict&&body.id===seeded.target){conflict=true;await route.fetch({postData:JSON.stringify({...copied,content:{...copied.content,title:'Concurrent edit'}})});}
  await route.continue();
 });
 await dialog.getByRole('button',{name:'Kopier spørsmål',exact:true}).click();await dialog.getByText(/endret i en annen fane/).waitFor();
 const after=await read(seeded.target);assert.equal(after.content.title,'Concurrent edit');assert.deepEqual(after.content.questions,copied.content.questions);
 await dialog.getByRole('button',{name:'Avbryt',exact:true}).click();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.deepEqual(errors,[]);
 console.log('Selection, current edits, order, append, privacy, capacity, lost-response retry, concurrent edit protection and mobile layout passed.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
