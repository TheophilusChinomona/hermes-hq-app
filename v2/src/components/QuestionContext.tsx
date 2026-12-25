import { MarkdownBody } from './Message'

// Keep linked requests on the same display-only boundary as linked replies.
export function QuestionContext({text,inert=false}:{text:string;inert?:boolean}) {
  return <div className="question-context markdown"><MarkdownBody text={text} inert={inert}/></div>
}
