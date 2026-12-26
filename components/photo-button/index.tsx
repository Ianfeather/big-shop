import { useRef } from 'react';
import Button from '@components/button';
import Spinner from '@components/recipe-form/spinner';
import PhotoIcon from '@components/svg/photo';
import styles from './index.module.css';

interface PhotoButtonProps {
  label: string;
  // Never called with an empty list.
  onPhotos: (files: File[]) => void;
  multiple?: boolean;
  // Opens a phone's camera straight away, so its saved photos can't be chosen.
  capture?: boolean;
  importing: boolean;
  disabled?: boolean;
}

// The browser's own file input cannot be styled, so it is hidden behind a
// Button that clicks it. type="button" because Method Import sits inside the
// recipe form, which a plain button would submit.
const PhotoButton = ({ label, onPhotos, multiple, capture, importing, disabled = importing }: PhotoButtonProps) => {
  const input = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        type="file"
        accept="image/*"
        capture={capture ? 'environment' : undefined}
        multiple={multiple}
        ref={input}
        className={styles.fileInput}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          // Cleared so that choosing the same photo again still counts as a change.
          e.target.value = '';
          if (files.length) onPhotos(files);
        }}
      />
      <Button type="button" style="primary" disabled={disabled} onClick={() => input.current?.click()}>
        <PhotoIcon className={styles.photoIcon} />
        {label}
        { importing && <Spinner /> }
      </Button>
    </>
  );
};

export default PhotoButton;
