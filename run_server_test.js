import fetch from 'node-fetch';
(async () => {
  const res = await fetch('http://localhost:3000/api/download-zip');
  console.log(res.status);
})();
