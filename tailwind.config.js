/** @type {import('tailwindcss').Config} */

/*
 * Harmonia de cor 60/30/10 — somente cor, sem mudar disposição ou função:
 *   60% Cinza Reciclado: fundo, superfícies, listas, bordas e texto neutro.
 *   30% Verde Coleta: hero, estrutura, seleção, progresso e receita.
 *   10% Amarelo Triagem: ação principal e atenção.
 * Vermelho fica só como sinal pequeno de saída/erro/vencimento.
 * As escalas antigas são apelidos destas paletas para todas as telas
 * herdarem a mesma harmonia sem redesenhar nenhum item.
 */
const gray = {
  50: '#f7f8f6',
  100: '#eceeea',
  200: '#dde3dc',
  300: '#c3cbc3',
  400: '#9fb0a5',
  500: '#7b8a80',
  600: '#5b6a63',
  700: '#46554d',
  800: '#2e3d36',
  900: '#17211d',
  950: '#101713',
};

const green = {
  50: '#eef4ef',
  100: '#dde5de',
  200: '#bcd0be',
  300: '#8fb49a',
  400: '#4f956b',
  500: '#27875a',
  600: '#1c7a4d',
  700: '#1d6545',
  800: '#1c463c',
  900: '#173a32',
  950: '#102a24',
};

const yellow = {
  50: '#fdf3d7',
  100: '#fbe3ae',
  200: '#f7cf7a',
  300: '#f3b93f',
  400: '#f5bc45',
  500: '#f0a818',
  600: '#c98200',
  700: '#8a5a00',
  800: '#6b4a00',
  900: '#4a3200',
  950: '#241a05',
};

const red = {
  50: '#fdf0ef',
  100: '#f6d9d6',
  200: '#edb8b2',
  300: '#dd8a80',
  400: '#c94f43',
  500: '#b3261e',
  600: '#a11f18',
  700: '#8c1d18',
  800: '#701712',
  900: '#57120e',
  950: '#3d0c09',
};

/* Estados antes azuis/violetas viram verde-cinza de estrutura. */
const structure = {
  50: '#eef2ef',
  100: '#dde5de',
  200: '#c8d6cc',
  300: '#aebbb2',
  400: '#7b8a80',
  500: '#52635a',
  600: '#355247',
  700: '#29483c',
  800: '#1c463c',
  900: '#17211d',
  950: '#101713',
};

module.exports = {
  presets: [require('nativewind/preset')],
  content: ['./app/**/*.{ts,tsx}', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        white: '#f7f8f6',
        black: '#17211d',
        slate: gray,
        gray,
        zinc: gray,
        neutral: gray,
        stone: gray,
        emerald: green,
        green,
        teal: green,
        lime: green,
        amber: yellow,
        yellow,
        orange: yellow,
        rose: red,
        red,
        sky: structure,
        blue: structure,
        cyan: structure,
        indigo: structure,
        violet: structure,
        purple: structure,
        fuchsia: structure,
        pink: structure,
        brand: green,
        action: yellow,
        hero: '#1c463c',
        heroDeep: '#12332b',
        'hero-deep': '#12332b',
        canvas: '#eceeea',
        surface: '#f7f8f6',
        surfaceAlt: '#f4f7f4',
        'surface-alt': '#f4f7f4',
        line: '#d4dad4',
        ink: '#17211d',
        muted: '#5b6a63',
        income: '#1c7a4d',
        incomeSoft: '#eef4ef',
        'income-soft': '#eef4ef',
        expense: '#b3261e',
        expenseSoft: '#fdf0ef',
        'expense-soft': '#fdf0ef',
      },
      borderRadius: {
        card: '20px',
        row: '16px',
        control: '14px',
        sheet: '28px',
      },
    },
  },
  plugins: [],
};
