import './index.css';

import { context, requestExpandedMode } from '@devvit/web/client';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

export const Splash = () => {
  return (
    <div className="flex flex-col justify-center items-center min-h-screen gap-4 bg-white dark:bg-gray-900">
      <h1 className="text-3xl font-bold text-center text-gray-900 dark:text-white">
        📻 HIVEMIND FM
      </h1>
      <p className="text-base text-center text-gray-600 dark:text-gray-300">
        Hey {context.username ?? 'listener'} — tune in to the crowd.
      </p>
      <button
        className="flex items-center justify-center bg-[#d93900] dark:bg-orange-600 text-white h-11 rounded-full cursor-pointer transition-colors px-5 hover:bg-[#c23300] dark:hover:bg-orange-700"
        onClick={(e) => requestExpandedMode(e.nativeEvent, 'game')}
      >
        Tap to Start
      </button>
    </div>
  );
};

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
