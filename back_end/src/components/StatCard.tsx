import { Card, Group, Text, ThemeIcon } from '@mantine/core'

interface StatCardProps {
  /** 指标名称 */
  label: string
  /** 指标数值 */
  value: number | string
  /** 图标 */
  icon: string
  /** 主题色 */
  color?: string
  /** 补充说明 */
  hint?: string
}

/**
 * 看板顶部的指标卡
 */
export function StatCard({ label, value, icon, color = 'sage', hint }: StatCardProps) {
  return (
    <Card withBorder shadow="sm" padding="lg" radius="md">
      <Group justify="space-between" wrap="nowrap">
        <div>
          <Text size="sm" c="dimmed">
            {label}
          </Text>
          <Text fz={30} fw={700} lh={1.2} mt={4} c="ink.8">
            {value}
          </Text>
          {hint ? (
            <Text size="xs" c="dimmed" mt={4}>
              {hint}
            </Text>
          ) : null}
        </div>

        <ThemeIcon size={46} radius="md" variant="light" color={color}>
          <span style={{ fontSize: 22 }}>{icon}</span>
        </ThemeIcon>
      </Group>
    </Card>
  )
}
