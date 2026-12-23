const MiB = 1024 ** 2
const office = {
  docx:'wordprocessingml.document', xlsx:'spreadsheetml.sheet', pptx:'presentationml.presentation'
}
const imageTypes = {png:'png',jpg:'jpeg',jpeg:'jpeg',webp:'webp',gif:'gif'}
const fail = message => { throw Error(message) }

export function checkBatch(files) {
  if (files.length > 10 || files.reduce((n,f) => n + f.size, 0) > 24 * MiB)
    fail('每次最多 10 个附件，合计不超过 24 MiB')
  for (const f of files) {
    if (!Number.isInteger(f.size) || f.size < 1 || f.size > 12 * MiB)
      fail(f.name + '：文件为空或超过 12 MiB')
  }
}

/** @param {File} file */
export async function readAttachment(file) {
  checkBatch([file])
  const {name,size} = file
  const ext = name.toLowerCase().split('.').pop()
  const data = new Uint8Array(await file.arrayBuffer())
  if (data.length !== size) fail(name+'：读取不完整')
  const header = String.fromCharCode(...data.subarray(0,12))
  const image = header.startsWith('\x89PNG\r\n\x1a\n') ? 'png'
    : header.startsWith('\xff\xd8\xff') ? 'jpeg'
    : /^GIF8[79]a/.test(header) ? 'gif'
    : /^RIFF[\s\S]{4}WEBP/.test(header) ? 'webp' : ''
  let type = file.type.toLowerCase()
  const mismatch = () => fail(name+'：文件内容与格式不符、文件损坏或不支持该类型')
  if (image || type.startsWith('image/') || Object.hasOwn(imageTypes,ext)) {
    if (!image || (name.includes('.') && imageTypes[ext] !== image) ||
        (type && type !== 'application/octet-stream' && type !== 'image/'+image)) mismatch()
    type = 'image/'+image
    if (image === 'png') {
      const {crc32} = await import('./extract.js')
      const view = new DataView(data.buffer)
      if (data.length < 45 || view.getUint32(16)*view.getUint32(20) > 25000000 ||
          String.fromCharCode(...data.slice(-8,-4)) !== 'IEND') mismatch()
      for (let i=8; i<data.length;) {
        if (i+12 > data.length) mismatch()
        const end = i + 8 + view.getUint32(i)
        if (end+4 > data.length || crc32(data.subarray(i+4,end)) !== view.getUint32(end)) mismatch()
        i = end+4
      }
    }
    if (image === 'jpeg' && !(data.at(-2)===255 && data.at(-1)===217)) mismatch()
    const decoder = new ImageDecoder({type,data})
    try {
      await decoder.tracks.ready
      if (decoder.tracks.selectedTrack.frameCount !== 1) fail(name+'：请转换为静态图片')
      const {image:frame} = await decoder.decode()
      const pixels = frame.displayWidth * frame.displayHeight
      frame.close()
      if (pixels > 25000000) fail(name+'：图片超过 2500 万像素')
    } catch (e) {
      if (e.name === 'Error') throw e
      mismatch()
    } finally { decoder.close() }
  } else if (ext === 'pdf' || header.startsWith('%PDF-')) {
    if (ext !== 'pdf' || !header.startsWith('%PDF-')) mismatch()
    type = 'application/pdf'
  } else if (Object.hasOwn(office,ext)) {
    if (header.startsWith('\xd0\xcf\x11\xe0')) fail(name+'：加密或旧版 Office 文件，请另存为未加密的新版格式')
    if (!header.startsWith('PK\x03\x04')) mismatch()
    type = 'application/vnd.openxmlformats-officedocument.'+office[ext]
  } else {
    const {isTextAttachment} = await import('./extract.js')
    if (!isTextAttachment(file) || header.startsWith('PK\x03\x04') || header.startsWith('MZ\x90')) mismatch()
    if (!type || type === 'application/octet-stream') type = 'text/plain'
  }
  const sha256 = new Uint8Array(await crypto.subtle.digest('SHA-256',data)).toHex()
  return {name,size,type,sha256,base64:data.toBase64()}
}

/** @param {AttachmentRef[]} refs */
export async function restoreAttachments(refs) {
  checkBatch(refs)
  const files = []
  for (const ref of refs) {
    const base64 = await desktop.readAttachment(ref)
    const file = await readAttachment(new File([Uint8Array.fromBase64(base64)],ref.name,{type:ref.type}))
    if (file.sha256 !== ref.sha256 || file.type !== ref.type) fail('附件完整性校验失败')
    files.push(file)
  }
  return files
}

export function bindAttachments(input, picker, add) {
  picker.addEventListener('change', () => add([...picker.files]))
  input.addEventListener('paste', e => {
    const files = [...e.clipboardData.files]
    if (!files.length) return
    e.preventDefault()
    add(files)
  })
  for (const event of ['dragover','drop']) document.addEventListener(event, e => {
    if (!(e instanceof DragEvent) || !e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    if (event === 'drop') add([...e.dataTransfer.files])
  })
}
