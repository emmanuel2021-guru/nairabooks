import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/** Hover pill that grows from the centre (ghost buttons & nav links). */
const growPill =
  "relative isolate before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] before:bg-surfaceAlt before:opacity-0 before:scale-50 before:transition-[transform,opacity] before:duration-nb-fast before:ease-nb-standard hover:before:scale-100 hover:before:opacity-100 motion-reduce:before:transition-none"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold transition-[color,background-color,border-color,transform,opacity] duration-nb-fast ease-nb-standard focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98] motion-reduce:active:scale-100 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primaryHover",
        emerald: "bg-primary text-primary-foreground hover:bg-primaryHover",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        outline: "border border-borderSubtle bg-surface text-ink hover:bg-surfaceAlt",
        secondary: "bg-surfaceSubtle text-ink hover:bg-borderSubtle",
        soft: "bg-surfaceAlt text-ink hover:bg-surfaceSubtle",
        ghost: `text-ink ${growPill}`,
        link: "text-ink underline-offset-4 hover:underline",
      },
      size: {
        default: "min-h-[44px] px-5 py-2.5",
        sm: "min-h-[38px] px-3.5 text-xs",
        lg: "min-h-[48px] px-7 text-base",
        icon: "h-11 w-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button"
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    )
  }
)
Button.displayName = "Button"

export { Button, buttonVariants, growPill }
