import { useMutation } from '@tanstack/react-query';
import useAuth from '@hooks/use-auth';
import { nextApiPost, nextApiPostFormData } from '../lib/api-client';
import { resizeImage } from '../lib/resize-image';
import type { PhotoResult } from '../lib/recipe-import/read-photo';

const POLL_MS = 1500;
// Two minutes. A photo usually takes 5 to 25 seconds.
const MAX_POLLS = 80;
// In a row. A phone can lose its connection for a moment while the model works.
const MAX_LOST_POLLS = 3;

// Resizes a photo and has /api/recipe-image read it. `mode: 'method'` reads only
// the instructions off the page, for a Method Import, and `mode: 'inventory'` the
// food in a cupboard or fridge; without one the route returns every Recipe in the
// photo. The route only starts the read, so this then asks for the result until
// there is one.
//
// The hook belongs in the component that owns the source tabs, not beside the
// button: switching tabs unmounts the button, and the import carries on.
//
// The route needs the token because each call spends OpenAI credit. It writes no
// Big Shop state, so there is nothing to invalidate.
export default function usePhotoImport<Result>(mode?: 'method' | 'inventory') {
  const { getAccessTokenSilently } = useAuth();

  const { mutateAsync, isPending } = useMutation({
    mutationFn: async (photo: Blob) => {
      const formData = new FormData();
      formData.append('image', await resizeImage(photo), 'photo.jpg');
      if (mode) formData.append('mode', mode);
      const { id } = await nextApiPostFormData<{ id: string }>('/api/recipe-image', formData, await getAccessTokenSilently());

      let lost = 0;
      for (let poll = 0; poll < MAX_POLLS; poll++) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        let answer: PhotoResult;
        try {
          answer = await nextApiPost<PhotoResult>('/api/recipe-image/result', { id }, await getAccessTokenSilently());
          lost = 0;
        } catch (error) {
          lost += 1;
          if (lost === MAX_LOST_POLLS) throw error;
          continue;
        }
        if (answer.status === 'done') return answer.result as Result;
        if (answer.status === 'failed') throw new Error('This photo could not be read. Please try again.');
      }
      throw new Error('This photo took too long to read. Please try again.');
    }
  });

  return { readPhoto: mutateAsync, reading: isPending };
}
