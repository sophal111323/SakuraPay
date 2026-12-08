import { SAKURAPAY_COLORS, SAKURAPAY_SHADOWS, SAKURAPAY_TYPOGRAPHY } from './tokens';

export const sakuraPayTailwindPreset = {
  theme: {
    extend: {
      colors: {
        sakura: {
          primary: SAKURAPAY_COLORS.primaryPurple,
          deep: SAKURAPAY_COLORS.deepPurple,
          lavender: SAKURAPAY_COLORS.lavender,
          soft: SAKURAPAY_COLORS.softPurple,
          white: SAKURAPAY_COLORS.white,
          bg: SAKURAPAY_COLORS.background,
          text: SAKURAPAY_COLORS.text,
          muted: SAKURAPAY_COLORS.mutedText,
          success: SAKURAPAY_COLORS.success,
          warning: SAKURAPAY_COLORS.warning,
          danger: SAKURAPAY_COLORS.danger,
        },
      },
      fontFamily: {
        sans: [SAKURAPAY_TYPOGRAPHY.fontSans],
        mono: [SAKURAPAY_TYPOGRAPHY.fontMono],
      },
      boxShadow: {
        glass: SAKURAPAY_SHADOWS.glass,
        'glass-hover': SAKURAPAY_SHADOWS.glassHover,
        soft: SAKURAPAY_SHADOWS.soft,
        modal: SAKURAPAY_SHADOWS.modal,
      },
      backgroundImage: {
        'sakura-ambient':
          'radial-gradient(circle at 10% 6%, rgba(233, 213, 255, 0.72) 0%, rgba(250, 249, 255, 0) 44%), radial-gradient(circle at 88% 12%, rgba(243, 232, 255, 0.88) 0%, rgba(250, 249, 255, 0) 48%), radial-gradient(circle at 52% 94%, rgba(252, 231, 243, 0.55) 0%, rgba(250, 249, 255, 0) 52%)',
        'sakura-pill':
          'linear-gradient(135deg, #8B5CF6 0%, #6D28D9 52%, #5B21B6 100%)',
        'sakura-surface':
          'linear-gradient(180deg, rgba(255, 255, 255, 0.90) 0%, rgba(250, 247, 255, 0.76) 100%)',
      },
      borderRadius: {
        '2xl': '1rem',
        '3xl': '1.375rem',
      },
    },
  },
};

export default sakuraPayTailwindPreset;
