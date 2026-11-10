import Reactotron from "reactotron-react-native";
import { QueryClientManager, reactotronReactQuery } from "reactotron-react-query";
import { reactotronRedux } from "reactotron-redux";
import { queryClient } from "@/lib/queryClient";

// Handles: network requests, API logs, AsyncStorage, JS errors
const queryClientManager = new QueryClientManager({ queryClient });
const reactotron = Reactotron.configure({ name: "ERP Mobile App" })
  .useReactNative({
    networking: true,
    asyncStorage: true,
    errors: true,
  })
  .use(reactotronRedux())
  .use(reactotronReactQuery(queryClientManager))
  .connect();

export default reactotron;
