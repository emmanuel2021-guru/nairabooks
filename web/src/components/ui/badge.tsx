import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors duration-nb-fast ease-nb-standard focus:outline-none focus:ring-2 focus:ring-ring",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-surfaceSubtle text-ink",
        secondary:
          "border-transparent bg-surfaceSubtle text-mutedInk",
        emerald:
          "border-transparent bg-positiveSoft text-positiveSoftInk",
        amber:
          "border-transparent bg-warningSoft text-warningSoftInk",
        iosBlue:
          "border-transparent bg-secondarySoft text-secondarySoftInk",
        destructive:
          "border-transparent bg-destructiveSoft text-destructiveSoftInk",
        outline: "border-transparent bg-surfaceSubtle text-mutedInk",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}

export { Badge, badgeVariants }
