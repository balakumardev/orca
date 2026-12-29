import type * as React from 'react'
import type { VariantProps } from 'class-variance-authority'
import type { commandItemVariants } from './command-list-variants'

export type CommandOptionProps = Omit<React.ComponentProps<'div'>, 'onSelect'> &
  VariantProps<typeof commandItemVariants> & {
    selected: boolean
    /** Rendered as `data-value`, the identity automation reads from command rows. */
    value?: string
    disabled?: boolean
    onHighlight?: () => void
    onSelect?: () => void
  }
