/* jshint -W097 */
// jshint strict:true
/*jslint node: true */
/*jslint esversion: 8 */
'use strict';

/**
 * Reads the complete body as Buffer. Like before the timeout is not limiting the total
 * duration, it is the maximum time without receiving any data.
 */
async function readUrl(address, timeout, controller) {
    var timedOut = false;
    var timer = setTimeout(function() {
        timedOut = true;
        controller.abort();
    }, timeout);

    try {
        var url = new URL(address);
        var headers = {};
        if (url.username || url.password) {
            // fetch rejects URLs containing credentials
            var credentials = decodeURIComponent(url.username) + ':' + decodeURIComponent(url.password);
            headers.Authorization = 'Basic ' + Buffer.from(credentials).toString('base64');
            url.username = '';
            url.password = '';
        }

        var response = await fetch(url, {headers: headers, signal: controller.signal});
        timer.refresh();
        var chunks = [];
        if (response.body) {
            for await (var chunk of response.body) {
                timer.refresh();
                chunks.push(chunk);
            }
        }
        return {statusCode: response.status, body: Buffer.concat(chunks)};
    }
    catch (error) {
        if (timedOut) throw new Error('Timeout after ' + timeout + 'ms');
        // fetch only reports "fetch failed", the reason is contained in the cause
        throw error.cause || error;
    }
    finally {
        clearTimeout(timer);
    }
}

function HttpRequestTransport(options, protocol) {
    this.options = options;
    this.protocol = protocol;

    this.requestTimer = null;
    this.abortController = null;
    this.stopRequests = false;

    if (!this.options.transportHttpRequestTimeout) this.options.transportHttpRequestTimeout = 2000;
    var self = this;
    this.protocol.setTransportResetCallback(function() {
    });
}

HttpRequestTransport.prototype.init = function init() {
    this.protocol.initState(); // init State from protocol instance
};

HttpRequestTransport.prototype.process = function process() {
    var self = this;
    var controller = new AbortController();
    this.abortController = controller;

    function finish(error, response) {
        // Leave the promise, exceptions of the user callback are no HTTP errors
        setImmediate(function() {
            if (self.abortController !== controller) return; // stopped in the meantime
            self.abortController = null;
            self.handleResponse(error, response);
        });
    }

    readUrl(this.options.transportHttpRequestUrl, this.options.transportHttpRequestTimeout, controller).then(function(response) {
        finish(null, response);
    }, finish);
};

HttpRequestTransport.prototype.handleResponse = function handleResponse(error, response) {
    var self = this;
    if (!error && response.statusCode === 200) {
        var body = response.body;
        var counter = 0;
        while (body && body.length > 0 && (counter === 0 || !self.protocol.isProcessComplete())) {
            if (self.protocol.checkMessage(body)) {
                body = self.protocol.handleMessage(body);
                if (self.options.debug === 2 && body) self.options.logger('REMAINING DATA AFTER MESSAGE HANDLING: ' + body);
            } else {
                self.protocol.callUserCallback(new Error('Received Message do not match protocol: ' + body), null);
            }
            counter++;
        }
    }
    else {
        self.options.logger('ERROR ON HTTP REQUEST: ' + (response ? response.statusCode : '') + ': ' + error);
    }
    if (self.protocol.isProcessComplete() && !self.stopRequests) {
        if (self.options.requestInterval >= 0) {
            if (self.options.debug === 2) self.options.logger('SCHEDULE NEXT RUN IN ' + self.options.requestInterval + 's');
            self.requestTimer = setTimeout(function() {
                self.protocol.initState(); // reset Protocol instance because it will be a new session
                self.process(); // and open port again
            }, self.options.requestInterval*1000);
        }
        else {
            self.stop();
        }
    }
};

HttpRequestTransport.prototype.stop = function stop(callback) {
    this.stopRequests = true;
    if (this.requestTimer) clearTimeout(this.requestTimer);
    if (this.abortController) {
        var controller = this.abortController;
        this.abortController = null;
        controller.abort();
    }
    if (callback) callback();
};

module.exports = HttpRequestTransport;
