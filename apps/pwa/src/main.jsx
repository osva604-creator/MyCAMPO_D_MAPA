import React from 'react';import{createRoot}from'react-dom/client';import{MapModule}from'../../../packages/map-module/src/index.jsx';import'./style.css';
createRoot(document.getElementById('root')).render(<React.StrictMode><MapModule/></React.StrictMode>);
