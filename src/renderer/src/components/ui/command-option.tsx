'use client'

import * as React from 'react'
import type { VariantProps } from 'class-variance-authority'

import { cn } from '@/lib/class-names'
import { COMMAND_ITEM_BASE_CLASS, commandItemVariants } from './command-list-variants'

type CommandOptionProps = Omit<React.ComponentProps<'div'>, 'onSelect'> &
  VariantProps<typeof commandItemVariants> & {
    selected: boolean
    /** Rendered as `data-value`, the identity automation reads from command rows. */
    value?: string
    disabled?: boolean
    onHighlight?: () => void
    onSelect?: () => void
  }

/** A listbox option cmdk never sees, for windowed lists that own selection; omitting `cmdk-item` keeps cmdk's DOM queries off it. */
export function CommandOption({
  className,
  selection,
  density,
  emphasis,
  shape,
  selected,
  value,
  disabled = false,
  onHighlight,
  onSelect,
  ...props
}: CommandOptionProps): React.JSX.Element {
  return (
    <div
      data-slot="command-item"
      data-value={value}
      role="option"
      aria-selected={selected}
      data-selected={selected}
      aria-disabled={disabled}
      data-disabled={disabled}
      // Like cmdk, moving over the already-highlighted option does no work.
      onPointerMove={disabled || selected ? undefined : onHighlight}
      onClick={disabled ? undefined : onSelect}
      className={cn(
        COMMAND_ITEM_BASE_CLASS,
        commandItemVariants({ selection, density, emphasis, shape }),
        className
      )}
      {...props}
    />
  )
}
