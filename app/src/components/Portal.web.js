import { createPortal } from 'react-dom';

// Renders children straight into <body>, outside any transformed parent (the ScrollView has one).
export default function Portal({ children }) {
  return typeof document === 'undefined' ? children : createPortal(children, document.body);
}
