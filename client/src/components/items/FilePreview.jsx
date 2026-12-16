import { useEffect, useState } from 'react';
import { Download, FileQuestion } from 'lucide-react';
import { attachmentsApi } from '../../api/endpoints';
import { errorMessage } from '../../api/client';
import { saveBlobResponse } from '../../lib/download';
import { formatBytes } from '../../lib/format';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { EmptyState, PageSpinner } from '../ui/Feedback';
import { toast } from '../../stores/toastStore';

const TEXT_TYPES = ['text/plain', 'text/markdown', 'text/csv', 'application/json'];
export const canPreview = (mime) => mime.startsWith('image/') || mime === 'application/pdf' || TEXT_TYPES.includes(mime);

/**
 * Previews are rendered from a decrypted blob fetched with the session cookie –
 * the server never serves files inline.
 */
export function FilePreview({ attachment, onClose }) {
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    if (!attachment) return undefined;
    let url = null;
    let cancelled = false;
    setState({ loading: true });
    attachmentsApi
      .download(attachment.id)
      .then(async (res) => {
        if (cancelled) return;
        if (TEXT_TYPES.includes(attachment.mimeType)) {
          setState({ text: await res.data.text(), response: res });
        } else {
          url = URL.createObjectURL(new Blob([res.data], { type: attachment.mimeType }));
          setState({ url, response: res });
        }
      })
      .catch((err) => !cancelled && setState({ error: errorMessage(err) }));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [attachment]);

  const download = () => {
    if (state.response) saveBlobResponse(state.response, attachment.name);
  };

  if (!attachment) return null;
  const { mimeType } = attachment;
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={attachment.name}
      description={`${formatBytes(attachment.size)}`}
      footer={
        <Button icon={Download} onClick={download} disabled={!state.response}>
          Download
        </Button>
      }
    >
      {state.loading && <PageSpinner />}
      {state.error && <EmptyState icon={FileQuestion} title="This file can't be shown">{state.error}</EmptyState>}
      {state.url && mimeType.startsWith('image/') && (
        <img src={state.url} alt={attachment.name} className="mx-auto max-h-[70vh] rounded-lg object-contain" />
      )}
      {state.url && mimeType === 'application/pdf' && (
        <iframe src={state.url} title={attachment.name} className="h-[70vh] w-full rounded-lg border border-line" />
      )}
      {state.text !== undefined && (
        <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-sunken p-4 font-mono text-[13px] text-ink">
          {state.text}
        </pre>
      )}
    </Modal>
  );
}

export async function downloadAttachment(attachment) {
  try {
    const res = await attachmentsApi.download(attachment.id);
    saveBlobResponse(res, attachment.name);
  } catch (err) {
    toast.error(errorMessage(err, 'The download failed.'));
  }
}
