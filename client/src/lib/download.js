/** Extract the file name from a Content-Disposition header (RFC 6266 / 5987). */
export function filenameFromDisposition(header, fallback = 'download') {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      /* fall through */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1] : fallback;
}

/** Save an axios blob response as a file. */
export function saveBlobResponse(response, fallbackName) {
  const name = filenameFromDisposition(response.headers?.['content-disposition'], fallbackName);
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}
