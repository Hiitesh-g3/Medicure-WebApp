import { useEffect } from "react";
import { useNotice } from "../store/useNotice";

const NoticeBanner = () => {
  const { message, clear } = useNotice();
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(clear, 6000);
    return () => clearTimeout(t);
  }, [message, clear]);
  if (!message) return null;
  return (
    <div role="alert" className="bg-amber-100 text-amber-900 text-center text-sm py-2" onClick={clear}>
      {message}
    </div>
  );
};

export default NoticeBanner;
