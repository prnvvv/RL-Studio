interface AgentAvatarProps {
  name: string
}

function initials(name: string): string {
  const parts = name
    .trim()
    .split(/[\s_-]+/)
    .filter((part) => part.length > 0)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
}

export function AgentAvatar({ name }: AgentAvatarProps) {
  return (
    <span className="pw-avatar" aria-hidden="true">
      {initials(name)}
    </span>
  )
}
