import styles from './TopicPill.module.css'

interface TopicPillProps {
  label: string
}

export function TopicPill({label}: TopicPillProps) {
  return <span className={styles.root}>{label}</span>
}
