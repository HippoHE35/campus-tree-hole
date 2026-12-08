import { createTheme, type MantineColorsTuple } from '@mantine/core'

/**
 * 鼠尾草绿主色（与手机端前台同一套色板，保证两端视觉统一）
 */
const sage: MantineColorsTuple = [
  '#EAF5F0',
  '#D3E9E0',
  '#A8D3C2',
  '#7CBCA4',
  '#59A88B',
  '#43997A',
  '#358E6E',
  '#2A7A5E',
  '#21694F',
  '#175A43',
]

/** 雾霭蓝辅色 */
const harbor: MantineColorsTuple = [
  '#EDF3F8',
  '#D8E6EF',
  '#B4CDE0',
  '#8DB3CE',
  '#6D9CBC',
  '#5A8FAF',
  '#4F819F',
  '#41738F',
  '#37687F',
  '#2C5C70',
]

/**
 * 后台主题
 */
export const theme = createTheme({
  primaryColor: 'sage',
  colors: { sage, harbor },
  defaultRadius: 'md',
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  headings: {
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
    fontWeight: '600',
  },
  components: {
    Card: {
      defaultProps: { withBorder: true, shadow: 'sm' },
    },
    Paper: {
      defaultProps: { withBorder: true },
    },
  },
})
