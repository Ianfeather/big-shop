import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import Button from '@components/button';
import Message from '@components/message';
import PhotoButton from '@components/photo-button';
import Spinner from '@components/recipe-form/spinner';
import SourceTabs from '@components/source-tabs';
import useAuth from '@hooks/use-auth';
import usePhotoImport from '@hooks/use-photo-import';
import { nextApiPost } from '../../lib/api-client';
import styles from './index.module.css';

interface MethodImportProps {
  // What is in the Method box right now. Only used to decide whether an
  // extraction can be dropped straight in or has to be offered first.
  currentMethod: string;
  onMethod: (method: string) => void;
  // The cook arrived by clicking the pencil beside an empty Method, so they are
  // already here to fill it in - opening straight onto the link field saves them
  // saying so twice.
  defaultOpen?: boolean;
}

type Source = 'url' | 'photo';

const SOURCE_TABS: { id: Source; label: string }[] = [
  { id: 'url', label: 'From a link' },
  { id: 'photo', label: 'From a photo' },
];

// Fills in a Recipe's Method on its own, from the page it came from or from a
// photograph of the cookbook it came out of.
//
// The gap this closes: a Recipe imported from a photo or a link often arrives
// with ingredients and no method, and until now the only way to fix that was to
// type the method out - even though the method was right there on the same page
// the ingredients were read from. The Method section on the Recipe page shows a
// pencil while it is empty; that pencil lands here.
//
// Whole-recipe import is not reused for this. It would return a name, a tag set
// and an ingredient list for a Recipe that already has all three, and the cook
// would have to be asked which of them to keep.
const MethodImport = ({ currentMethod, onMethod, defaultOpen = false }: MethodImportProps) => {
  const [source, setSource] = useState<Source | null>(defaultOpen ? 'url' : null);
  const [urlValue, setUrlValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  // An extraction that arrived while there was already a method to lose. Held
  // here for the cook to accept or throw away rather than applied.
  const [offered, setOffered] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);
  const { getAccessTokenSilently } = useAuth();

  // Read at the moment an extraction lands rather than closed over when it was
  // started. An import takes seconds, and the cook may have typed a method
  // themselves in the meantime - which is precisely when overwriting it without
  // asking would be worst.
  const currentMethodRef = useRef(currentMethod);
  useEffect(() => {
    currentMethodRef.current = currentMethod;
  }, [currentMethod]);

  const parseUrlMutation = useMutation({
    mutationFn: async (payload: { url: string }) => {
      const token = await getAccessTokenSilently();
      return nextApiPost<{ method: string }>('/api/parse-method-url', payload, token);
    }
  });

  // A method the cook has not asked to lose is never overwritten: it is offered
  // instead. An empty Method box - which is how nearly everyone gets here - is
  // filled in directly, because there is nothing to weigh it against.
  const deliver = (method: string) => {
    if (!method.trim()) {
      setError('That did not contain a method. Try another link or photo, or type it in below.');
      return;
    }
    if (currentMethodRef.current.trim()) {
      setOffered(method);
      return;
    }
    onMethod(method);
    setApplied(true);
    setSource(null);
  };

  const reset = () => {
    setError(null);
    setApplied(false);
    setOffered(null);
  };

  const { importPhoto, importing } = usePhotoImport<{ method?: string }>({
    mode: 'method',
    onStart: reset,
    onInvalidFile: () => setError('Please choose an image file (JPEG, PNG, etc).'),
    onUploadError: (err) => setError(err instanceof Error ? err.message : 'Could not upload that photo. Please try again.'),
    onFailed: (job) => setError(job.error || 'Could not read a method from that photo. Try again, or type it in below.'),
    onCompleted: (job) => deliver(job.result?.method || '')
  });

  const fetchFromUrl = async (rawUrl: string) => {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed) return;

    let parsedUrl;
    try {
      parsedUrl = new URL(trimmed);
    } catch {
      setError('That does not look like a link. Paste the full address, starting with https://');
      return;
    }

    reset();

    try {
      const { method } = await parseUrlMutation.mutateAsync({ url: parsedUrl.href });
      deliver(method || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read a method from that link.');
    }
  };

  const working = parseUrlMutation.isPending || importing;

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <span className={styles.title}>No method yet?</span>
        <span className={styles.hint}>Read it off the original page, or photograph the page of the book.</span>
      </div>

      <SourceTabs
        tabs={SOURCE_TABS}
        selected={source}
        onSelect={(id) => { setSource(id); setError(null); }}
        className={styles.sources}
      />

      { source === 'url' && (
        <div className={styles.sourceSection}>
          <label htmlFor="method-import-url" className={styles.inputLabel}>Recipe link</label>
          <div className={styles.inputGroup}>
            <input
              id="method-import-url"
              className={styles.input}
              placeholder="https://"
              autoComplete="off"
              type="text"
              value={urlValue}
              onChange={(e) => setUrlValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); fetchFromUrl(urlValue); } }}
            />
            <Button
              style="primary"
              disabled={working}
              onClick={(e) => { e.preventDefault(); fetchFromUrl(urlValue); }}
            >
              Fetch
              { parseUrlMutation.isPending && <Spinner /> }
            </Button>
          </div>
        </div>
      )}

      { source === 'photo' && (
        <div className={styles.sourceSection}>
          <PhotoButton label="Photograph the method" onPhoto={importPhoto} importing={importing} disabled={working} />
          <p className={styles.hint}>Fit the whole set of instructions in the frame - the ingredient list can be left out.</p>
        </div>
      )}

      { offered && (
        <div className={styles.offer}>
          <p className={styles.offerHint}>There is already a method here. This is what came back:</p>
          <pre className={styles.offerPreview}>{offered}</pre>
          <div className={styles.offerActions}>
            <Button style="primary" onClick={(e) => { e.preventDefault(); onMethod(offered); setOffered(null); setApplied(true); setSource(null); }}>
              Replace the method
            </Button>
            <Button onClick={(e) => { e.preventDefault(); setOffered(null); }}>Keep what I have</Button>
          </div>
        </div>
      )}

      { applied && <p className={styles.applied}>Method filled in below - read it over, then save the recipe.</p> }

      { error && <div className={styles.error}><Message message={error} status="error" /></div> }
    </div>
  );
};

export default MethodImport;
