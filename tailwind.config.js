/** @type {import('tailwindcss').Config} */
module.exports = {
  presets: [require('nativewind/preset')],
  content: ['./app/**/*.{ts,tsx}', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#ecfdf5',
          100: '#d1fae5',
          200: '#a7f3d0',
          500: '#10b981',
          600: '#059669',
          700: '#047857',
          800: '#065f46',
          900: '#064e3b',
        },
        /** v195 — tokens do redesign (paleta do app, tons mais próximos da referência). */
        hero: '#064e3b',
        /** v196 — segunda parada do gradiente do hero (#064E3B → #04382b, esboço). */
        heroDeep: '#04382b',
        canvas: '#f3f5f8',
        surface: '#ffffff',
        surfaceAlt: '#f8fafc',
        line: '#e6eaf0',
        ink: '#0f172a',
        muted: '#475569',
        income: '#059669',
        incomeSoft: '#ecfdf5',
        expense: '#e11d48',
        expenseSoft: '#fff1f2',
      },
      borderRadius: {
        /** v195 — raios do redesign. */
        card: '20px',
        row: '16px',
        control: '14px',
        sheet: '28px',
      },
    },
  },
  plugins: [],
};
