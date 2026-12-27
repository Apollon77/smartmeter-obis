/* jshint -W097 */
// jshint strict:true
/*jslint node: true */
/*jslint esversion: 6 */
'use strict';

/**
 * Hands over data which were received completely (e.g. the content of a file) to the protocol.
 * All problems are reported via the user callback of the protocol.
 *
 * @param {object} transport the transport with options, protocol, stopRequests and errorReported
 * @param {Buffer} data the received data
 * @returns {boolean} true if the data could be processed without an error
 */
function processMessages(transport, data) {
    var protocol = transport.protocol;
    var options = transport.options;
    var counter = 0;

    transport.errorReported = false; // set to true by the transport when the protocol reports an error

    while (data && data.length > 0 && !transport.stopRequests && (counter === 0 || !protocol.isProcessComplete())) {
        if (!protocol.checkMessage(data)) {
            protocol.callUserCallback(new Error('Received Message do not match protocol: ' + data), null);
            return false; // the data will not change anymore, so there is no need to check them again
        }
        data = protocol.handleMessage(data);
        if (options.debug === 2 && data) options.logger('REMAINING DATA AFTER MESSAGE HANDLING: ' + data);
        counter++;
    }

    if (transport.stopRequests || transport.errorReported) return false;
    if (counter > 0 && protocol.isProcessComplete()) return true;
    protocol.callUserCallback(new Error('Received Message is incomplete'), null);
    return false;
}

module.exports = processMessages;
