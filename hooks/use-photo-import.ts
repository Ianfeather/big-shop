import { useMutation } from '@tanstack/react-query';
import useAuth from '@hooks/use-auth';
import { nextApiPostFormData } from '../lib/api-client';
import { resizeImage } from '../lib/resize-image';

// Resizes a photo and has /api/recipe-image read it. `mode: 'method'` reads only
// the instructions off the page, for a Method Import, and `mode: 'inventory'` the
// food in a cupboard or fridge; without one the route returns every Recipe in the
// photo.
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
      return nextApiPostFormData<Result>('/api/recipe-image', formData, await getAccessTokenSilently());
    }
  });

  return { readPhoto: mutateAsync, reading: isPending };
}
