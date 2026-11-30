/**
 * Mensajes claros cuando un archivo no se puede decodificar.
 * Safari en iPhone no decodifica WebM ni Opus/OGG con Web Audio.
 */
const ext = (name: string) => (name.match(/\.([^.]+)$/)?.[1] ?? '').toLowerCase();

const IOS_UNSUPPORTED = ['webm', 'opus', 'ogg', 'oga', 'mkv'];

export function decodeErrorMessage(fileName: string, mime: string, ios: boolean): string {
  const e = ext(fileName);
  const isIosBad = IOS_UNSUPPORTED.includes(e) || /webm|ogg|opus|matroska/.test(mime);
  if (ios && isIosBad) {
    return `El iPhone no puede leer «${fileName}» (${e.toUpperCase() || mime}). Conviértelo a MP3 o M4A en el PC.`;
  }
  if (['mp4', 'mov', 'm4v'].includes(e) || mime.startsWith('video/')) {
    return `No pude sacar el audio de «${fileName}». Puede que el video no tenga sonido o use un códec raro.`;
  }
  return `No pude leer «${fileName}». Formatos que funcionan: MP3, WAV, M4A, AAC, MP4 y MOV.`;
}
