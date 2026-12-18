import {useMemo} from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import type {Formula} from '../shared/tex'

export default function FormulaView({value}:{value:Formula}){
  const {tex,block,source}=value
  const result=useMemo(()=>{
    try{
      return katex.renderToString(tex,{displayMode:block,throwOnError:true,trust:false,
        strict:'error',maxSize:24,maxExpand:500,output:'htmlAndMathml'})
    } catch {return ''}
  },[tex,block])
  if(!result)return <code>{source}</code>
  return <span className={block?'math-formula display':'math-formula'} title={source} dangerouslySetInnerHTML={{__html:result}}/>
}
