import test from 'node:test'
import assert from 'node:assert/strict'
import {alias,nameChange,editExtra,hideModels,modelCatalog,hiddenKeys,extras,safeName} from '../src/shared/providerMenus'
import {parseWindow} from '../src/shared/contextWindow'
import type {ModelOptionProvider} from '../vendor/hermes/gateway-contract.generated'
const original={slug:'local',name:'Local',models:['one','two'],featured_models:['one']} as ModelOptionProvider

test('menu labels leave original IDs and the current model intact',()=>{
  const renamed=nameChange(nameChange({unrelated:true},'LOCAL','  Local machine '),'local',' For review ','two')
  const visible=editExtra(renamed,'Local','org/third')
  assert.equal(alias(visible,'Local','two'),'For review')
  assert.equal(visible.unrelated,true)
  const prefs=hideModels(visible,'LOCAL',['one','two'],true)
  const list=modelCatalog(prefs,[original],'local','one')
  assert.equal(list[0].name,'Local machine')
  assert.deepEqual(list[0].models,['one','org/third'])
  assert.deepEqual(original.models,['one','two'])
  const off=hideModels(prefs,'Local',['*'],true)
  assert.deepEqual(modelCatalog(off,[original]),[])
  assert.deepEqual(modelCatalog(off,[original],'local','two')[0].models,['two'])
  assert.deepEqual(extras(editExtra(off,'LOCAL','org/third',true),'local'),[])
  assert.equal(hiddenKeys(off).size,3)
})
test('model IDs, labels and token limits reject invalid or sensitive input',()=>{
 for(const id of ['https://invalid.example','reset','*','a b','sk-example','?token'])
   assert.throws(()=>editExtra({},'local',id))
 for(const label of ['Bearer credential','https://invalid.example','abc\nabc'])assert.equal(safeName(label),'')
 for(const valid of ['64k','64,000','0.064M tokens','64000'])assert.equal(parseWindow(valid).value,64000)
 for(const invalid of ['-100k','63999','101M','2.5','none','','8k'])assert.ok(parseWindow(invalid).error)
 for(const auto of ['0','Auto','Automatic'])assert.equal(parseWindow(auto).value,0)
})

test('catalog-only model menus retain an unlisted current ID without offering it as a choice', () => {
  const prefs = editExtra({}, 'local', 'custom')
  const [provider] = modelCatalog(prefs, [original], 'local', 'retired', true)
  assert.deepEqual(provider.models, ['retired', 'one', 'two'])
  assert.deepEqual(provider.unavailable_models, ['retired'])
  assert.deepEqual(modelCatalog(prefs, [original])[0].models, ['one', 'two', 'custom'])
})

test('a hidden provider keeps only starred models and preserves unavailable flags', () => {
  const hidden = hideModels({}, 'local', ['*', 'two'], true)
  const rows = modelCatalog(hidden, [{ ...original, unavailable_models: ['two'] }], undefined, undefined,
    false, (provider, id) => provider === 'local' && id === 'two')
  assert.deepEqual(rows[0].models, ['two'])
  assert.deepEqual(rows[0].unavailable_models, ['two'])
})
