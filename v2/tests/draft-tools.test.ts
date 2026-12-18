import {test} from 'node:test'
import assert from 'node:assert/strict'
import {draftURL,linkRef,uniqueLinks,splitLinks,withLinks} from '../src/shared/draftLinks'
import {commandGroups,commandStars,toggleCommand} from '../src/shared/commandFavorites'
import {allowedSetting} from '../src/shared/sync'
import {commandKey} from '../src/shared/commandFavorites'

test('command stars follow the native account key, normalize, hide missing skills and evict only the oldest',()=>{
 assert.ok(allowedSetting(commandKey))
 const stars=commandStars(['','/Notes','/notes','/plan','/model','/private arg',false,12])
 assert.deepEqual(stars,['/notes','/plan','/model'])
 const rows=[['/model','Pick'],['/context','Show'],['/notes','Learn']]
 assert.deepEqual(commandGroups(rows,stars),[[rows[2],rows[0]],[rows[1]]])
 assert.deepEqual(commandGroups(rows,toggleCommand(stars,'/NOTES')),[[rows[0]],[rows[1],rows[2]]])
 const all=commandStars(Array.from({length:52},(_,i)=>'/item'+i))
 assert.equal(all.length,50)
 assert.equal(all[0],'/item2')
})

test('URL attachments validate schemes, preserve parameters and encode native references without hidden extra lines',()=>{
 assert.equal(draftURL('  Example.com/page  '),'https://Example.com/page')
 assert.equal(draftURL('127.0.0.1:5000/log'),'https://127.0.0.1:5000/log')
 for(const text of ['','word','//host','javascript:alert(1)','file:///local','ftp://example.com','data:text/plain,abc','http://','https://a@host','https://user:key@example.com','https://x.test\n@file:note','example.com:912345','https://x.test\\@private'])assert.equal(draftURL(text),undefined,text)
 const values=['example.com','https://EXAMPLE.COM:443/','https://example.com/post(a)?b=1&c=2#details']
 const links=uniqueLinks(values)
 assert.equal(links.length,2)
 assert.equal(linkRef(links[1]),'@url:`'+values[2]+'`')
 const sent=withLinks('What did I miss?',values)
 assert.equal(sent,'@url:https://example.com\n'+linkRef(links[1])+'\n\nWhat did I miss?')
 assert.equal(withLinks(sent,links),sent)
 assert.deepEqual(splitLinks(sent),{text:'What did I miss?',links})
 assert.deepEqual(splitLinks(withLinks('',links)),{text:'',links})
 assert.deepEqual(splitLinks(withLinks('a',["https://x.test/foo`bar"])),{text:'a',links:['https://x.test/foo`bar']})
 for(const text of ['@url:javascript:alert(1)','@url:bad','```\n@url:https://example.com\n```','line\n@url:https://example.com\nline'])assert.deepEqual(splitLinks(text),{text,links:[]})
})
