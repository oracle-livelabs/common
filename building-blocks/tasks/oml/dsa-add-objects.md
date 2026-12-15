<!--
    {
        "name":"Add objects to your Data Science Agent conversation",
        "description":"Steps to add objects to your Data Science Agent conversation"
    }
-->



To improve the precision and efficiency of Data Science Agent's responses, you can manually add database objects to a conversation. 

In this task, you will open the Objects pane from the Data Science Agent chat interface. The Objects pane shows user objects associated with the conversation and objects created by Data Science Agent. you will add the bank marketing dataset objects to the conversation. These objects provide Data Science Agent with the data context required for later prompts and analysis.

To add objects to your conversation:

1. On the Conversations listing page, click the `Predict Subscription` conversation to open it. The Predict Subscription conversation opens in the Data Science Agent chat interface.

    ![Predict Subscription conversation listed on the Data Science Agent Conversations page](images/dsa-conv-listing-page.png "Predict Subscription Conversation")

2. On the `Predict Subscription` chat interface, click **Objects** on the top right corner of the page. The Objects pane opens on the right side of the page.

    ![Objects pane showing no user objects or agent objects associated with the conversation](images/dsa-objects-pane-1a.png "Objects Pane Before Adding Objects")

3. On the Objects pane, click the **+** icon to add objects to the conversation. The Object Management dialog opens. You can also search for objects by typing the object name in the search box.

    ![Objects Management dialog used to select objects for the conversation](images/dsa-objects-pane-1.png "Objects Management Dialog")

4. In the Object Management dialog, click **Show other schemas** to view objects present in schemas besides your own.

    ![Objects Management dialog used to select objects for the conversation](images/dsa-object-mgmt-1.png "Objects Management Dialog")

5. In the Objects field, click the down arrow to select objects from the drop-down list. 

    ![Objects Management dialog used to select objects for the conversation](images/dsa-object-mgmt-2.png "Objects Management Dialog")

    Search and select the following tables from the drop-down list:

    ![Objects Management dialog used to select objects for the conversation](images/dsa-object-mgmt-3.png "Objects Management Dialog")
    * `OMLUSER.CLIENTS`
    * `OMLUSER.CONTACTS`
    * `OMLUSER.PAST_CAMPAIGNS`
    * `OMLUSER.PROSPECTS`

    >**Note:** You can associate multiple objects with the conversation.

6. Click **OK**. The selected objects are added to the conversation and are listed under the User Objects section.

    ![Objects Management dialog showing four selected OMLUSER objects](images/dsa-objects-pane-2a.png "Selected Objects in Objects Management Dialog")

7. Click **X** to exit the Objects pane. This closes the Objects pane and returns you to the chat interface.

This completes the task of adding objects to the `Predict Subscription` conversation.