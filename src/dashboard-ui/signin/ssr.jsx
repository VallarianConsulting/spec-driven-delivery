import { renderToString } from 'react-dom/server';
import { Signin } from './Signin.jsx';

export const render = () => renderToString(<Signin />);
