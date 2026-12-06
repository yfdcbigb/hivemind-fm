import { reddit } from '@devvit/web/server';

export const createPost = async (title = 'Hivemind FM') => {
  return await reddit.submitCustomPost({
    title,
  });
};
