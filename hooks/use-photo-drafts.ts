import { useEffect, useReducer, useRef, useState } from 'react';
import useAuth from '@hooks/use-auth';
import usePhotoImport from '@hooks/use-photo-import';
import { loadPhotoDrafts, savePhotoDrafts } from '../lib/photo-drafts-store';
import { draftsReducer, NO_DRAFTS } from '../lib/recipe-import/drafts';
import type { PhotographedRecipe } from '../lib/recipe-import/extract';

// How many photos are read at the same time.
const AT_ONCE = 3;
const SAVE_DELAY = 300;

// The batch of photos being turned into Recipes on the New Recipe page.
export default function usePhotoDrafts() {
  const { user } = useAuth();
  const userId = user?.sub;
  const [state, dispatch] = useReducer(draftsReducer, NO_DRAFTS);
  const [restored, setRestored] = useState(false);
  const { readPhoto } = usePhotoImport<{ recipes: PhotographedRecipe[] }>();
  const queue = useRef<{ id: string; image: Blob }[]>([]);
  const active = useRef(0);

  useEffect(() => {
    if (!userId) return;
    let current = true;
    loadPhotoDrafts(userId).then((saved) => {
      if (!current) return;
      if (saved) dispatch({ type: 'restored', saved });
      setRestored(true);
    });
    return () => { current = false; };
  }, [userId]);

  // Held back until the saved batch is in, which an early save would overwrite.
  const unsaved = useRef<typeof state>(undefined);
  useEffect(() => {
    if (!userId || !restored) return;
    unsaved.current = state;
    const timer = setTimeout(() => {
      unsaved.current = undefined;
      savePhotoDrafts(userId, state);
    }, SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [userId, restored, state]);

  useEffect(() => () => {
    if (userId && unsaved.current) savePhotoDrafts(userId, unsaved.current);
  }, [userId]);

  const readNext = async () => {
    const photo = active.current < AT_ONCE ? queue.current.shift() : undefined;
    if (!photo) return;
    active.current += 1;
    try {
      const { recipes } = await readPhoto(photo.image);
      dispatch({ type: 'read', photoId: photo.id, recipes });
    } catch (error) {
      dispatch({
        type: 'failed',
        photoId: photo.id,
        error: error instanceof Error ? error.message : 'This photo could not be read.',
      });
    }
    active.current -= 1;
    readNext();
  };

  const read = (photos: { id: string; image: Blob }[]) => {
    queue.current.push(...photos);
    photos.forEach(() => readNext());
  };

  const addPhotos = (files: File[]) => {
    const photos = files.map((image) => ({ id: crypto.randomUUID(), image }));
    dispatch({ type: 'added', photos });
    read(photos);
  };

  const retryPhoto = (photoId: string) => {
    const photo = state.photos.find(({ id }) => id === photoId);
    if (!photo) return;
    dispatch({ type: 'retried', photoId });
    read([{ id: photo.id, image: photo.image }]);
  };

  return { ...state, dispatch, addPhotos, retryPhoto };
}
