/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './index.html',
    './src/**/*.{js,jsx,ts,tsx}'
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"SF Pro Text"', '"SF Pro Display"', '"Kantumruy Pro"', '"Khmer OS Siemreap"', 'system-ui', 'sans-serif'],
        mono: ['"SF Mono"', '"JetBrains Mono"', '"Cascadia Code"', 'Consolas', 'monospace']
      },
      colors: {
        studio: {
          bg: '#141519',
          panel: '#1d1f26',
          card: '#252832',
          border: 'rgba(255, 255, 255, 0.14)',
          cyan: '#0A84FF',
          gold: '#FF9F0A'
        },
        mac: {
          bg: '#141519',
          surface: '#1d1f26',
          elevated: '#262932',
          control: '#2e323d',
          blue: '#0A84FF',
          green: '#30D158',
          orange: '#FF9F0A',
          red: '#FF453A',
          purple: '#BF5AF2',
          indigo: '#5E5CE6',
          teal: '#64D2FF'
        }
      },
      boxShadow: {
        'cyan-glow': '0 8px 24px rgba(10, 132, 255, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.28)',
        'gold-glow': '0 8px 22px rgba(255, 159, 10, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.24)',
        'mac-window': '0 24px 64px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.14)',
        'mac-panel': '0 20px 50px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.20)',
        'mac-popover': '0 24px 64px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(255, 255, 255, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.20)'
      }
    }
  },
  plugins: []
};
