import Link from 'next/link'
import { MouseEvent, useState } from 'react';
import styles from './index.module.css'
import roundButton from '../round-button/index.module.css';
import Logout from '../identity/logout';
import { UserIcon } from '@components/svg';

const UserMenu = () => {
  const [isOpen, setOpen] = useState(false);
  const toggleMenu = (e: MouseEvent) => {
    e.preventDefault();
    setOpen(!isOpen);
  }

  return (
    <div className={styles.userMenu}>
      <button className={roundButton.button} onClick={toggleMenu} aria-expanded={isOpen} aria-label="Account menu">
        <UserIcon className={roundButton.icon} />
      </button>
      {
        isOpen && (
          <div className={styles.userMenuContainer}>
            {/* Closed by hand, because a link to the page already open changes
                nothing that would close it. */}
            <Link href="/kitchen" className={styles.link} onClick={() => setOpen(false)}>
              Your Kitchen
            </Link>
            <Link href="/account" className={styles.link} onClick={() => setOpen(false)}>
              Account
            </Link>
            <Logout className={`${styles.logout} ${styles.link}`} />
          </div>
        )
      }
    </div>
  )
}

export default UserMenu;
