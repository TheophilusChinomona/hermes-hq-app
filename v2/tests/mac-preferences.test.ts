import test from 'node:test'
import assert from 'node:assert/strict'
import { completionChoices, shouldPlayCue } from '../src/completionSound'
test('all Mac completion sounds and legacy choices are addressable and repeated events deduplicate per conversation', () => {
  assert.equal(new Set(completionChoices.map(([id]) => id)).size, 17)
  assert.equal(shouldPlayCue('chat', 100), true)
  assert.equal(shouldPlayCue('other', 101), true)
  assert.equal(shouldPlayCue('chat', 2099), false)
  assert.equal(shouldPlayCue('chat', 2100), true)
})

test('Dock appearance follows the Mac independently and the artwork catalog rejects paths, inherited keys and unknown looks',async()=>{
  const {dockChoice,dockIcons,dockLook}=await import('../src/shared/dockIcon')
  assert.equal(Object.keys(dockIcons).length,20)
  for(const icon of Object.keys(dockIcons)){
    for(const look of ['light','dark','automatic']){
      const selected=dockChoice({icon,look})
      assert.equal(dockLook(selected,true),look==='light'?'light':'dark')
      assert.equal(dockLook(selected,false),look==='dark'?'dark':'light')
    }
  }
  for(const icon of ['../another','constructor','__proto__',null])
    assert.throws(()=>dockChoice({icon,look:'dark'}),/available Dock/)
  assert.throws(()=>dockChoice({icon:'AppIcon',look:'../dark'}),/available Dock/)
})


test('each shared completion sound keeps its selected variant while muted and recognizes local tones',async()=>{
  const {changeCue,completionSound}=await import('../src/completionSound')
  for(let id=1;id<=14;id++){
    const picked=changeCue({appearance:{}},String(id))
    assert.equal(completionSound(picked),String(id))
    const off=changeCue(picked,'')
    assert.equal(completionSound(off),'')
    assert.equal(off.appearance['hqn.completionSoundVariant'],id)
    assert.equal(completionSound({appearance:{...off.appearance,'hqn.completionSoundOn':true}}),String(id))
    assert.equal(completionSound(changeCue(off,'soft')),'soft')
    assert.equal(completionSound(changeCue(off,'bell')),'bell')
  }
  assert.equal(completionSound({appearance:{'hqn.completionSoundOn':true,'hqn.completionSoundVariant':-1}}),'1')
  assert.equal(completionSound({appearance:{}}),'')
})

test('completion volume normalizes the mixed peak with headroom and respects silence', async () => {
  const {cueGain, cueVolume} = await import('../src/completionSound')
  assert.equal(cueVolume(undefined), 65)
  assert.equal(cueVolume(NaN), 65)
  assert.equal(cueVolume(200), 100)
  assert.equal(cueVolume(-5), 0)
  for (const peak of [0.008, 0.033, 0.08, 1.2]) {
    const mix = new Float32Array([-peak, peak / 2])
    for (const volume of [0, 25, 65, 100]) {
      assert(Math.abs(-mix[0] * cueGain(mix, volume) - volume * 0.007) < 1e-6)
    }
  }
  assert.equal(cueGain(new Float32Array(10), 100), 0)
})
