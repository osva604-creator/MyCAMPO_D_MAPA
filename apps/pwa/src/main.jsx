import React from 'react';
import {createRoot} from 'react-dom/client';
import MapApp from './MapApp.jsx';
import './style.css';

createRoot(document.getElementById('root')).render(<React.StrictMode><MapApp/></React.StrictMode>);
