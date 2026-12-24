import { useRef } from 'react';
import Button from '@components/button';
import Spinner from '@components/recipe-form/spinner';
import PhotoIcon from '@components/svg/photo';
import styles from './index.module.css';

interface PhotoButtonProps {
  label: string;
  onPhoto: (file: File) => void;
  importing: boolean;
  disabled?: boolean;
}

// The browser's own file input cannot be styled, so it is hidden behind a
// Button that clicks it. type="button" because Method Import sits inside the
// recipe form, which a plain button would submit.
const PhotoButton = ({ label, onPhoto, importing, disabled = importing }: PhotoButtonProps) => {
  const input = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        type="file"
        accept="image/*"
        capture="environment"
        ref={input}
        className={styles.fileInput}
        onChange={(e) => { const file = e.target.files?.[0]; if (file) onPhoto(file); }}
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
