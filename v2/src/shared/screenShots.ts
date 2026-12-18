export type Capture={token:string;at:number;caption:string}
export type CaptureRequest={action:'list';profile:string}|{action:'read';token:string}
export type CaptureResult={items:Capture[];unavailable?:boolean}|{data:string}|{expired:true}
