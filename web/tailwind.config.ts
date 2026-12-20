import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

const config: Config = {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
  	extend: {
  		colors: {
  			canvas: 'rgb(var(--nb-background) / <alpha-value>)',
  			surface: 'rgb(var(--nb-surface) / <alpha-value>)',
  			surfaceAlt: 'rgb(var(--nb-surface-muted) / <alpha-value>)',
  			surfaceSubtle: 'rgb(var(--nb-surface-subtle) / <alpha-value>)',
  			inkBody: 'rgb(var(--nb-ink-body) / <alpha-value>)',
  			positive: 'rgb(var(--nb-positive) / <alpha-value>)',
  			positiveSoft: 'rgb(var(--nb-positive-soft-bg) / <alpha-value>)',
  			positiveSoftInk: 'rgb(var(--nb-positive-soft-foreground) / <alpha-value>)',
  			brand: 'rgb(var(--nb-brand) / <alpha-value>)',
  			night: 'rgb(var(--nb-night) / <alpha-value>)',
  			sidebar: 'rgb(var(--nb-sidebar) / <alpha-value>)',
  			highlight: 'rgb(var(--nb-highlight) / <alpha-value>)',
  			violetSoft: 'rgb(var(--nb-violet-soft-bg) / <alpha-value>)',
  			peachSoft: 'rgb(var(--nb-peach-soft-bg) / <alpha-value>)',
  			moneyOut: 'rgb(var(--nb-money-out) / <alpha-value>)',
  			moneyOutSoft: 'rgb(var(--nb-money-out-soft-bg) / <alpha-value>)',
  			moneyOutInk: 'rgb(var(--nb-money-out-ink) / <alpha-value>)',
  			accentGreen: 'rgb(var(--nb-accent-green) / <alpha-value>)',
  			accentRed: 'rgb(var(--nb-accent-red) / <alpha-value>)',
  			accentBlue: 'rgb(var(--nb-accent-blue) / <alpha-value>)',
  			accentYellow: 'rgb(var(--nb-accent-yellow) / <alpha-value>)',
  			accentSand: 'rgb(var(--nb-accent-sand) / <alpha-value>)',
  			ink: 'rgb(var(--nb-ink) / <alpha-value>)',
  			mutedInk: 'rgb(var(--nb-ink-muted) / <alpha-value>)',
  			borderSubtle: 'rgb(var(--nb-border) / <alpha-value>)',
  			borderInteractive: 'rgb(var(--nb-border-interactive) / <alpha-value>)',
  			primaryHover: 'rgb(var(--nb-primary-hover) / <alpha-value>)',
  			primarySoft: 'rgb(var(--nb-primary-soft-bg) / <alpha-value>)',
  			primarySoftInk: 'rgb(var(--nb-primary-soft-foreground) / <alpha-value>)',
  			secondarySoft: 'rgb(var(--nb-secondary-soft-bg) / <alpha-value>)',
  			secondarySoftInk: 'rgb(var(--nb-secondary-soft-foreground) / <alpha-value>)',
  			warning: 'rgb(var(--nb-warning) / <alpha-value>)',
  			warningSoft: 'rgb(var(--nb-warning-soft-bg) / <alpha-value>)',
  			warningSoftInk: 'rgb(var(--nb-warning-soft-foreground) / <alpha-value>)',
  			destructiveSoft: 'rgb(var(--nb-destructive-soft-bg) / <alpha-value>)',
  			destructiveSoftInk: 'rgb(var(--nb-destructive-soft-foreground) / <alpha-value>)',
  			background: 'hsl(var(--background))',
  			foreground: 'hsl(var(--foreground))',
  			card: {
  				DEFAULT: 'hsl(var(--card))',
  				foreground: 'hsl(var(--card-foreground))'
  			},
  			popover: {
  				DEFAULT: 'hsl(var(--popover))',
  				foreground: 'hsl(var(--popover-foreground))'
  			},
  			primary: {
  				DEFAULT: 'rgb(var(--nb-primary) / <alpha-value>)',
  				foreground: 'hsl(var(--primary-foreground))'
  			},
  			secondary: {
  				DEFAULT: 'rgb(var(--nb-secondary) / <alpha-value>)',
  				foreground: 'hsl(var(--secondary-foreground))'
  			},
  			muted: {
  				DEFAULT: 'hsl(var(--muted))',
  				foreground: 'hsl(var(--muted-foreground))'
  			},
  			accent: {
  				DEFAULT: 'hsl(var(--accent))',
  				foreground: 'hsl(var(--accent-foreground))'
  			},
  			destructive: {
  				DEFAULT: 'rgb(var(--nb-destructive) / <alpha-value>)',
  				foreground: 'hsl(var(--destructive-foreground))'
  			},
  			border: 'hsl(var(--border))',
  			input: 'hsl(var(--input))',
  			ring: 'hsl(var(--ring))'
  		},
  		boxShadow: {
  			window: 'var(--nb-shadow-window)',
  			card: 'var(--nb-shadow-card)'
  		},
  		transitionTimingFunction: {
  			'nb-standard': 'var(--nb-ease-standard)',
  			'nb-out': 'var(--nb-ease-out)',
  			'nb-in-out': 'var(--nb-ease-in-out)'
  		},
  		transitionDuration: {
  			'nb-fast': 'var(--nb-duration-fast)',
  			'nb-base': 'var(--nb-duration-base)'
  		},
  		borderRadius: {
  			lg: 'var(--radius)',
  			md: 'calc(var(--radius) - 2px)',
  			sm: 'calc(var(--radius) - 4px)'
  		},
  		// One size scale; larger sizes are set a little tighter, as display type should be.
  		// "table" (13px) is for dense rows.
  		fontSize: {
  			'2xs': ['0.6875rem', { lineHeight: '1rem' }],
  			xs: ['0.75rem', { lineHeight: '1rem' }],
  			table: ['0.8125rem', { lineHeight: '1.25rem' }],
  			sm: ['0.875rem', { lineHeight: '1.25rem' }],
  			base: ['1rem', { lineHeight: '1.5rem' }],
  			lg: ['1.125rem', { lineHeight: '1.75rem', letterSpacing: '-0.005em' }],
  			xl: ['1.25rem', { lineHeight: '1.75rem', letterSpacing: '-0.01em' }],
  			'2xl': ['1.5rem', { lineHeight: '2rem', letterSpacing: '-0.015em' }],
  			'3xl': ['1.875rem', { lineHeight: '2.25rem', letterSpacing: '-0.02em' }],
  			'4xl': ['2.25rem', { lineHeight: '2.5rem', letterSpacing: '-0.022em' }],
  			'5xl': ['3rem', { lineHeight: '1.1', letterSpacing: '-0.025em' }],
  			'6xl': ['3.75rem', { lineHeight: '1.05', letterSpacing: '-0.03em' }]
  		},
  		// Three weights only: regular (400), medium (500), semibold (600).
  		fontWeight: {
  			thin: '400',
  			extralight: '400',
  			light: '400',
  			bold: '600',
  			extrabold: '600',
  			black: '600'
  		},
  		fontFamily: {
  			heading: [
  				'var(--font-naira)',
  				'var(--font-ios-sans)',
  				'NairaGlyphFallback',
  				'-apple-system',
  				'BlinkMacSystemFont',
  				'system-ui',
  				'Roboto',
  				'sans-serif'
  			],
  			sans: [
  				'var(--font-naira)',
  				'var(--font-ios-sans)',
  				'NairaGlyphFallback',
  				'-apple-system',
  				'BlinkMacSystemFont',
  				'system-ui',
  				'Roboto',
  				'sans-serif'
  			],
  			mono: [
  				'var(--font-naira)',
  				'NairaGlyphFallback',
  				'"SF Mono"',
  				'ui-monospace',
  				'SFMono-Regular',
  				'var(--font-ios-mono)',
  				'Roboto',
  				'"Samsung Sans"',
  				'monospace'
  			]
  		},
  		keyframes: {
  			'accordion-down': {
  				from: {
  					height: '0'
  				},
  				to: {
  					height: 'var(--radix-accordion-content-height)'
  				}
  			},
  			'accordion-up': {
  				from: {
  					height: 'var(--radix-accordion-content-height)'
  				},
  				to: {
  					height: '0'
  				}
  			},
  			'nb-float': {
  				from: { transform: 'translateY(-4px)' },
  				to: { transform: 'translateY(4px)' }
  			},
  			'nb-rock': {
  				from: { transform: 'rotate(-6deg)' },
  				to: { transform: 'rotate(6deg)' }
  			},
  			'nb-drift': {
  				from: { transform: 'translateY(0)' },
  				to: { transform: 'translateY(6px)' }
  			},
  			'nb-tilt': {
  				from: { transform: 'rotate(0deg)' },
  				to: { transform: 'rotate(6deg)' }
  			},
  			'nb-appear': {
  				from: { opacity: '0', transform: 'scale(0.8)' },
  				to: { opacity: '1', transform: 'scale(1)' }
  			},
  			'nb-rise': {
  				from: { opacity: '0', transform: 'translateY(8px)' },
  				to: { opacity: '1', transform: 'translateY(0)' }
  			},
  			'nb-drop': {
  				from: { opacity: '0', transform: 'translateY(-10px)' },
  				to: { opacity: '1', transform: 'translateY(0)' }
  			},
  			'nb-grow-y': {
  				from: { transform: 'scaleY(0)' },
  				to: { transform: 'scaleY(1)' }
  			},
  			'nb-grow-x': {
  				from: { transform: 'scaleX(0)' },
  				to: { transform: 'scaleX(1)' }
  			}
  		},
  		animation: {
  			'accordion-down': 'accordion-down 0.22s ease-out',
  			'accordion-up': 'accordion-up 0.22s ease-out',
  			'nb-float': 'nb-float var(--nb-duration-float) ease infinite alternate',
  			'nb-rock': 'nb-rock var(--nb-duration-float) ease infinite alternate',
  			'nb-drift': 'nb-drift var(--nb-duration-float) ease infinite alternate',
  			'nb-tilt': 'nb-tilt var(--nb-duration-float) ease infinite alternate',
  			'nb-appear': 'nb-appear var(--nb-duration-base) ease-in var(--nb-delay-appear) both',
  			'nb-rise': 'nb-rise var(--nb-duration-base) var(--nb-ease-out) both',
  			'nb-drop': 'nb-drop var(--nb-duration-base) var(--nb-ease-out) both',
  			'nb-grow-y': 'nb-grow-y var(--nb-duration-grow) var(--nb-ease-out) both',
  			'nb-grow-x': 'nb-grow-x var(--nb-duration-grow) var(--nb-ease-out) both'
  		}
  	}
  },
  plugins: [tailwindcssAnimate],
};

export default config;
