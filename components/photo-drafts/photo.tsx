import { useEffect, useRef, useState } from 'react';
import styles from './index.module.css';

// Tapping switches between the whole photo in a small box and full width, which
// is what makes a page of small print readable.
const Photo = ({ image, alt }: { image: Blob; alt: string }) => {
  const [large, setLarge] = useState(false);
  const img = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const url = URL.createObjectURL(image);
    if (img.current) img.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [image]);

  return (
    <button
      type="button"
      className={`${styles.photo} ${large ? styles.large : ''}`}
      aria-label={`${large ? 'Shrink' : 'Enlarge'} ${alt}`}
      onClick={() => setLarge(!large)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a photo in this browser, which next/image cannot serve */}
      <img ref={img} alt={alt} />
    </button>
  );
};

export default Photo;
