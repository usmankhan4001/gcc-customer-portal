/** Browser side of an upload: get a one-time link, send the file to storage, then ask the server to save it. */
export async function uploadToVault(file: File, fields: Record<string, string>) {
  const post = async (path: string, body: Record<string, unknown>) => {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error ?? 'Upload failed. Please try again.');
    return data;
  };
  const meta = { ...fields, file_name: file.name };
  const { upload_url, r2_key } = await post('/api/vault/presign', { ...meta, file_size: file.size, mime_type: file.type, two_step: true });
  const put = await fetch(upload_url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!put.ok) throw new Error('The file could not be saved. Please try again.');
  await post('/api/vault/confirm', { ...meta, r2_key });
}
