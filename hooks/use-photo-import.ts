import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import useAuth from '@hooks/use-auth';
import { nextApiGet, nextApiPostFormData } from '../lib/api-client';
import { queryKeys } from '../lib/query-keys';
import { resizeImage } from '../lib/resize-image';

interface PhotoJob<Result> {
  status: 'completed' | 'failed' | 'processing';
  result?: Result;
  error?: string;
}

interface PhotoImportOptions<Result> {
  // Reads only the instructions off the page, for a Method Import. Without it
  // the route extracts a whole Recipe.
  mode?: 'method';
  // A file was chosen: clear whatever the last import left behind.
  onStart: () => void;
  onInvalidFile: () => void;
  onUploadError: (error: unknown) => void;
  onCompleted: (job: PhotoJob<Result>) => void;
  onFailed: (job: PhotoJob<Result>) => void;
}

// Photo Import: resize, upload to /api/recipe-image, then poll the job the
// upload hands back until it settles. An import ends in one call to one of the
// last four callbacks.
//
// The hook belongs in the component that owns the source tabs, not beside the
// button: switching tabs unmounts the button, and the import carries on.
export default function usePhotoImport<Result>({ mode, ...callbacks }: PhotoImportOptions<Result>) {
  const [jobId, setJobId] = useState<string>();
  const { getAccessTokenSilently } = useAuth();

  // An import takes seconds and its owner re-renders meanwhile, so callbacks
  // are read when they are needed rather than closed over when it started.
  const latest = useRef(callbacks);
  useEffect(() => {
    latest.current = callbacks;
  });

  // The route requires the token to authenticate the caller
  // (lib/authenticate.ts): it runs an OpenAI extraction and stores the result,
  // neither of which is on offer to an anonymous request. It is extraction only
  // and writes no Big Shop state, so there is nothing to invalidate.
  const uploadMutation = useMutation({
    mutationFn: async (formData: FormData) => {
      const token = await getAccessTokenSilently();
      return nextApiPostFormData<{ jobId: string }>('/api/recipe-image', formData, token);
    }
  });

  // refetchInterval stops itself once the job settles, and `enabled` stops the
  // query the moment jobId is cleared below.
  const { data: job } = useQuery<PhotoJob<Result>>({
    queryKey: queryKeys.recipeImageJob(jobId),
    enabled: !!jobId,
    // Every poll carries the token: the route resolves it to an Account and
    // hands back only that Account's job.
    queryFn: async () => {
      const token = await getAccessTokenSilently();
      return nextApiGet<PhotoJob<Result>>(`/api/recipe-image?jobId=${jobId}`, token);
    },
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'completed' || status === 'failed' ? false : 2000;
    }
  });

  // TanStack Query v5 removed useQuery's onSuccess/onError, so reacting to
  // polled data in an effect is the supported shape for this. Clearing jobId
  // drops the data with it, so a job settles once. (follow-ups.md #32)
  useEffect(() => {
    if (job?.status !== 'completed' && job?.status !== 'failed') return;

    setJobId(undefined); // eslint-disable-line react-hooks/set-state-in-effect
    if (job.status === 'completed') {
      latest.current.onCompleted(job);
    } else {
      latest.current.onFailed(job);
    }
  }, [job]);

  const importPhoto = async (file: File) => {
    latest.current.onStart();

    if (!file.type.startsWith('image/')) {
      latest.current.onInvalidFile();
      return;
    }

    try {
      const formData = new FormData();
      formData.append('image', await resizeImage(file), file.name);
      if (mode) formData.append('mode', mode);

      const upload = await uploadMutation.mutateAsync(formData);
      setJobId(upload.jobId);
    } catch (error) {
      latest.current.onUploadError(error);
    }
  };

  return { importPhoto, importing: uploadMutation.isPending || !!jobId };
}
