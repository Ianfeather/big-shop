import { MouseEventHandler, ReactNode } from 'react';
import Link from 'next/link';
import icons, { IconName } from '@components/svg';
import styles from './index.module.css';

// Renders as either a Next Link (href given) or a <button>, spreading ...rest
// onto whichever one — a precise discriminated-union type for that would cost
// more than it's worth here, so the rest props stay loosely typed.
interface ButtonProps {
  className?: string;
  onClick?: MouseEventHandler;
  children?: ReactNode;
  href?: string;
  icon?: IconName;
  // Only 'primary'/'danger' exist as classes in index.module.css - a
  // mismatched value here silently produces the literal string "undefined"
  // in the rendered className (styles[style] on a missing key) rather than
  // failing, so this is typed narrowly instead of as `string`.
  style?: 'primary' | 'danger';
  // Outline is the default. A solid fill (`outline={false}`) is for the one
  // button that finishes a form, so that it is the only thing on the page with
  // that much weight.
  outline?: boolean;
  iconOnly?: boolean;
  // Looks like a link. Every way out (Cancel, Discard) is one, and so is every
  // delete, in `danger`; the button that confirms a delete is solid.
  text?: boolean;
  [key: string]: unknown;
}

const Button = ({ className = '', onClick, children, href, icon, style, outline = true, iconOnly = false, text = false, ...rest }: ButtonProps) => {
  let classes = `${styles.button} ${className} ${style ? styles[style] : ''}`;
  if (outline) {
    classes += ` ${styles['outline']}`
  }
  if (iconOnly) {
    classes += ` ${styles['iconOnly']}`
  }
  if (text) {
    classes += ` ${styles['text']}`
  }
  const IconElement = icon ? icons[icon] : undefined;

  if (href) {
    return (
      <Link href={href} className={classes} onClick={onClick} {...rest}>
        { IconElement &&  <IconElement className={styles.svg} /> }
        {children}
      </Link>
    )
  }

  return (
    <button className={classes} onClick={onClick} {...rest}>
      { IconElement &&  <IconElement className={styles.svg} /> }
      {children}
    </button>
  )
}

export default Button;
