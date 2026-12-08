module.exports = function (api) {
  api.cache(true);
  return {
    presets: [['babel-preset-expo', { jsxImportSource: 'nativewind' }], 'nativewind/babel'],
    plugins: [
      // v193: React Compiler — o React memoriza sozinho o que redesenhar
      // (menos re-render nas listas); nenhum arquivo do app muda.
      ['babel-plugin-react-compiler', { target: '19' }],
    ],
  };
};
