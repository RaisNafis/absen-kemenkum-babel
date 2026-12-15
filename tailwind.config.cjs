/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/**/*.{html,js}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      colors: {
        brand: {
          bg: '#000000',
          surface: '#08080a',
          card: '#08080a',
          border: '#1e1e22',
          hover: '#141416',
          text: '#ffffff',
          muted: '#a1a1aa'
        }
      }
    }
  },
  plugins: [],
};
