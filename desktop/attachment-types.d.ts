interface Uint8Array {
  toHex(): string
  toBase64(): string
}
interface Uint8ArrayConstructor {
  fromBase64(data:string): Uint8Array<ArrayBuffer>
}
interface AttachmentRef {
  name:string
  size:number
  type:string
  sha256:string
}
declare const desktop: { readAttachment(ref:AttachmentRef): Promise<string> }
declare const chrome: {runtime: {sendMessage(message:object): Promise<{ok:boolean,error?:string,content?:string,reasoning?:string,usage?:object}>}}
